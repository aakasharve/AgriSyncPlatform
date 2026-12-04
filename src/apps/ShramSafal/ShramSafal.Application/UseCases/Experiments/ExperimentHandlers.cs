using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Results;
using AgriSync.SharedKernel.Contracts.Ids;
using ShramSafal.Application.Ports;
using ShramSafal.Domain.Audit;
using ShramSafal.Domain.Common;
using ShramSafal.Domain.Experiments;

namespace ShramSafal.Application.UseCases.Experiments;

// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task S3; D-208 the start rule; P1 the reviewed rule)
//
// The nine doors of शेतीतील प्रयोग. Every handler asks the same things in the same order, and writes nothing until all of them pass:
//   1. invalid command (an empty id, a missing part)                     -> ShramSafal.InvalidCommand
//   2. the experiment exists (create: the farm, the plot and the season) -> ShramSafal.Experiment.NotFound / FarmNotFound / PlotNotFound
//   3. ExperimentWriteGate (who, which plot, start / record / govern), then the entitlement gate SaveMachineHandler uses (PaidFeature.CreatePlot)
//   4. a replay of the same id is answered as saved with nothing written; a different change the domain cannot take is refused
//   5. the domain's own rules (ShramSafal.ExperimentInvalid.InvalidCommand, ...NotRunning, ...VersionStale, ...Conflict)
// A real change writes ONE audit row (who, role, farm, entity: doctrine P3) in the same save. Every Sathi reading (add or structure) goes through
// IFisReadingGuard first: a number nobody said is dropped. Until lane A registers the guard, a reading keeps no measurement and no Sathi line (fail closed).

/// <summary><c>experiment.create</c>: his idea on one plot. The experiment's id is the phone's.</summary>
public sealed class CreateExperimentHandler(IShramSafalRepository repository, IExperimentStore store, IEntitlementPolicy entitlementPolicy, IClock clock)
{
    public async Task<Result<ExperimentResult>> HandleAsync(CreateExperimentCommand command, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(command);
        if (command.ExperimentId == Guid.Empty || command.FarmId == Guid.Empty || command.PlotId == Guid.Empty || command.CropCycleId == Guid.Empty
            || command.Caller is null || command.Caller.UserId == Guid.Empty)
        {
            return ExperimentDoor.Invalid();
        }

        if (await repository.GetFarmByIdAsync(command.FarmId, ct) is null)
        {
            return Result.Failure<ExperimentResult>(ShramSafalErrors.FarmNotFound);
        }

        var plot = await repository.GetPlotByIdAsync(command.PlotId, ct);
        if (plot is null || plot.Id != command.PlotId || (Guid)plot.FarmId != command.FarmId)
        {
            return Result.Failure<ExperimentResult>(ShramSafalErrors.PlotNotFound);
        }

        if (command.CropCycleId is { } cycleId
            && (await repository.GetCropCycleByIdAsync(cycleId, ct) is not { } cycle || (Guid)cycle.FarmId != command.FarmId || cycle.PlotId != command.PlotId))
        {
            return Result.Failure<ExperimentResult>(ShramSafalErrors.CropCycleNotFound);
        }

        var now = clock.UtcNow;
        if (await ExperimentDoor.OpenAsync(repository, entitlementPolicy, command.FarmId, command.PlotId, null, command.Caller.UserId, WriteKind.Start, now, null, ct)
            is { } refusal)
        {
            return Result.Failure<ExperimentResult>(refusal);
        }

        if (await store.GetAsync(command.ExperimentId, ct) is { } known)
        {
            // A replay (a double tap, a restart while offline): answered as saved. The same id for another idea is never taken over.
            return (Guid)known.FarmId == command.FarmId && known.PlotId == command.PlotId && (Guid)known.CreatedBy == command.Caller.UserId
                ? ExperimentDoor.Done(known, known.Id)
                : Result.Failure<ExperimentResult>(ShramSafalErrors.ExperimentConflict);
        }

        var created = Experiment.Create(
            command.ExperimentId, new FarmId(command.FarmId), command.PlotId, command.CropCycleId, command.IdeaText, command.IdeaMode, command.StartKind,
            new UserId(command.Caller.UserId), now);
        if (created.IsFailure)
        {
            return Result.Failure<ExperimentResult>(created.Error);
        }

        await store.AddAsync(created.Value, ct);
        return await ExperimentDoor.SaveAsync(
            repository, created.Value, created.Value.Id, "ExperimentCreated", command.Caller,
            new { experimentId = command.ExperimentId, plotId = command.PlotId, cropCycleId = command.CropCycleId, startKind = command.StartKind.ToString(), phoneCreatedAtUtc = command.CreatedAtUtc },
            ct);
    }
}

/// <summary><c>experiment.answer.save</c>: one answer of the creation deck. Every save is a new row; an edit is a new answer.</summary>
public sealed class SaveExperimentAnswerHandler(IShramSafalRepository repository, IExperimentStore store, IEntitlementPolicy entitlementPolicy, IClock clock)
{
    public async Task<Result<ExperimentResult>> HandleAsync(SaveExperimentAnswerCommand command, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(command);
        if (command.AnswerId == Guid.Empty || command.ExperimentId == Guid.Empty || command.Caller is null || command.Caller.UserId == Guid.Empty)
        {
            return ExperimentDoor.Invalid();
        }

        var now = clock.UtcNow;
        var (experiment, refusal) = await ExperimentDoor.LoadAsync(repository, store, entitlementPolicy, command.ExperimentId, command.Caller.UserId, WriteKind.Start, now, null, ct);
        if (refusal is not null)
        {
            return Result.Failure<ExperimentResult>(refusal);
        }

        var answer = ExperimentAnswer.Create(
            command.AnswerId, experiment!, command.QuestionKey, command.QuestionJson, command.QuestionSource, command.PromptVersion, command.PromptHash,
            command.AnswerText, command.AnswerMode, command.FromKey, new UserId(command.Caller.UserId), ExperimentDoor.NotAfter(command.AnsweredAtUtc, now), now);
        if (answer.IsFailure)
        {
            return Result.Failure<ExperimentResult>(answer.Error);
        }

        await store.AddAnswerAsync(answer.Value, ct);
        return await ExperimentDoor.SaveAsync(
            repository, experiment!, answer.Value.Id, "ExperimentAnswerSaved", command.Caller,
            new { experimentId = experiment!.Id, answerId = command.AnswerId, questionKey = command.QuestionKey, mode = command.AnswerMode.ToString() },
            ct);
    }
}

/// <summary><c>experiment.confirm</c>: version 1, locked. A replayed confirm is answered with the version already made.</summary>
public sealed class ConfirmExperimentHandler(IShramSafalRepository repository, IExperimentStore store, IEntitlementPolicy entitlementPolicy, IClock clock)
{
    public async Task<Result<ExperimentResult>> HandleAsync(ConfirmExperimentCommand command, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(command);
        if (command.VersionId == Guid.Empty || command.ExperimentId == Guid.Empty || command.Caller is null || command.Caller.UserId == Guid.Empty
            || string.IsNullOrWhiteSpace(command.DraftJson))
        {
            return ExperimentDoor.Invalid();
        }

        var now = clock.UtcNow;
        var (experiment, refusal) = await ExperimentDoor.LoadAsync(repository, store, entitlementPolicy, command.ExperimentId, command.Caller.UserId, WriteKind.Start, now, null, ct);
        if (refusal is not null)
        {
            return Result.Failure<ExperimentResult>(refusal);
        }

        if (ExperimentProtocolJson.DraftProblem(command.DraftJson) is { } problem)
        {
            return Result.Failure<ExperimentResult>(ShramSafalErrors.ExperimentInvalid(problem));
        }

        var protocol = ExperimentProtocol.Create(command.DraftJson);
        if (protocol.IsFailure)
        {
            return Result.Failure<ExperimentResult>(protocol.Error);
        }

        var replay = experiment!.Versions.Any(v => v.Id == command.VersionId);
        var version = experiment.Confirm(command.VersionId, protocol.Value, command.StartDate, command.RemindersOn, command.Stamp, new UserId(command.Caller.UserId), now);
        if (version.IsFailure)
        {
            return Result.Failure<ExperimentResult>(version.Error);
        }

        if (replay)
        {
            return ExperimentDoor.Done(experiment, version.Value.Id);
        }

        await store.AddVersionAsync(version.Value, ct);
        return await ExperimentDoor.SaveAsync(
            repository, experiment, version.Value.Id, "ExperimentConfirmed", command.Caller,
            new { experimentId = experiment.Id, versionId = command.VersionId, versionNo = 1, startDate = command.StartDate, remindersOn = command.RemindersOn },
            ct);
    }
}

/// <summary><c>experiment.plan.update</c>: a new dated version with the whole new plan, on top of the current one. Version 1 is never touched.</summary>
public sealed class UpdateExperimentPlanHandler(IShramSafalRepository repository, IExperimentStore store, IEntitlementPolicy entitlementPolicy, IClock clock)
{
    public async Task<Result<ExperimentResult>> HandleAsync(UpdateExperimentPlanCommand command, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(command);
        if (command.VersionId == Guid.Empty || command.ExperimentId == Guid.Empty || command.Caller is null || command.Caller.UserId == Guid.Empty
            || command.BaseVersionNo < 1 || string.IsNullOrWhiteSpace(command.PlanJson))
        {
            return ExperimentDoor.Invalid();
        }

        var now = clock.UtcNow;
        var (experiment, refusal) = await ExperimentDoor.LoadAsync(repository, store, entitlementPolicy, command.ExperimentId, command.Caller.UserId, WriteKind.Govern, now, null, ct);
        if (refusal is not null)
        {
            return Result.Failure<ExperimentResult>(refusal);
        }

        if (experiment!.Versions.FirstOrDefault(v => v.Id == command.VersionId) is { } known)
        {
            return known.Kind == ExperimentVersionKind.PlanChange
                ? ExperimentDoor.Done(experiment, known.Id)
                : Result.Failure<ExperimentResult>(ShramSafalErrors.ExperimentConflict);
        }

        var current = experiment.Versions.OrderBy(v => v.VersionNo).LastOrDefault();
        if (current is null)
        {
            return Result.Failure<ExperimentResult>(ShramSafalErrors.ExperimentNotRunning);
        }

        var merged = ExperimentProtocolJson.WithPlan(current.ProtocolJson, command.PlanJson, out var problem);
        if (merged is null)
        {
            return Result.Failure<ExperimentResult>(ShramSafalErrors.ExperimentInvalid(problem!));
        }

        return await ExperimentDoor.NewVersionAsync(
            repository, store, experiment, command.VersionId, command.BaseVersionNo, ExperimentVersionKind.PlanChange, merged, command.ChangeNote ?? string.Empty,
            null, command.Caller, now, "ExperimentPlanChanged", ct);
    }
}

/// <summary><c>experiment.objective.add</c>: one more objective (and its criterion) as a new dated version.</summary>
public sealed class AddExperimentObjectiveHandler(IShramSafalRepository repository, IExperimentStore store, IEntitlementPolicy entitlementPolicy, IClock clock)
{
    public async Task<Result<ExperimentResult>> HandleAsync(AddExperimentObjectiveCommand command, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(command);
        if (command.VersionId == Guid.Empty || command.ExperimentId == Guid.Empty || command.Caller is null || command.Caller.UserId == Guid.Empty
            || command.BaseVersionNo < 1 || string.IsNullOrWhiteSpace(command.ObjectiveJson) || command.Placement is not ("same" or "new"))
        {
            return ExperimentDoor.Invalid();
        }

        var now = clock.UtcNow;
        var (experiment, refusal) = await ExperimentDoor.LoadAsync(repository, store, entitlementPolicy, command.ExperimentId, command.Caller.UserId, WriteKind.Govern, now, null, ct);
        if (refusal is not null)
        {
            return Result.Failure<ExperimentResult>(refusal);
        }

        if (experiment!.Versions.FirstOrDefault(v => v.Id == command.VersionId) is { } known)
        {
            return known.Kind == ExperimentVersionKind.Objective
                ? ExperimentDoor.Done(experiment, known.Id)
                : Result.Failure<ExperimentResult>(ShramSafalErrors.ExperimentConflict);
        }

        var current = experiment.Versions.OrderBy(v => v.VersionNo).LastOrDefault();
        if (current is null)
        {
            return Result.Failure<ExperimentResult>(ShramSafalErrors.ExperimentNotRunning);
        }

        var merged = ExperimentProtocolJson.WithObjective(current.ProtocolJson, command.ObjectiveJson, command.CriterionJson, out var problem);
        if (merged is null)
        {
            return Result.Failure<ExperimentResult>(ShramSafalErrors.ExperimentInvalid(problem!));
        }

        return await ExperimentDoor.NewVersionAsync(
            repository, store, experiment, command.VersionId, command.BaseVersionNo, ExperimentVersionKind.Objective, merged, null, command.SaidText ?? string.Empty,
            command.Caller, now, "ExperimentObjectiveAdded", ct, command.Placement);
    }
}

/// <summary>
/// <c>experiment.observation.add</c>: by anyone who may record on the plot, under his own name. With a reading (Sathi read it on the phone) the reading
/// is cleaned by the number rule and stored beside it; reviewed only when he saw it on the review card.
/// </summary>
public sealed class AddExperimentObservationHandler(
    IShramSafalRepository repository, IExperimentStore store, IEntitlementPolicy entitlementPolicy, IClock clock, IFisReadingGuard? readingGuard = null)
{
    public async Task<Result<ExperimentResult>> HandleAsync(AddExperimentObservationCommand command, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(command);
        if (command.ObservationId == Guid.Empty || command.ExperimentId == Guid.Empty || command.Caller is null || command.Caller.UserId == Guid.Empty
            || (command.Reading is not null && command.ReadingStamp is null))
        {
            return ExperimentDoor.Invalid();
        }

        var now = clock.UtcNow;
        var (experiment, refusal) = await ExperimentDoor.LoadAsync(repository, store, entitlementPolicy, command.ExperimentId, command.Caller.UserId, WriteKind.Record, now, null, ct);
        if (refusal is not null)
        {
            return Result.Failure<ExperimentResult>(refusal);
        }

        if (await store.GetObservationAsync(command.ObservationId, ct) is { } known)
        {
            return known.ExperimentId == experiment!.Id && (Guid)known.ByUserId == command.Caller.UserId
                ? ExperimentDoor.Done(experiment, known.Id)
                : Result.Failure<ExperimentResult>(ShramSafalErrors.ExperimentConflict);
        }

        var observation = ExperimentObservation.Record(
            command.ObservationId, experiment!, command.PlanItemId, command.DayNumber, command.Said, command.SaidMode, command.Outcome, command.FollowUpJson,
            new UserId(command.Caller.UserId), ExperimentDoor.NotAfter(command.RecordedAtUtc, now), now, ExperimentObservationSource.Farmer, null,
            reviewedAtRecord: command.Reviewed && command.Reading is not null);
        if (observation.IsFailure)
        {
            return Result.Failure<ExperimentResult>(observation.Error);
        }

        ExperimentObservationReading? reading = null;
        if (command.Reading is not null)
        {
            var cleaned = ExperimentReadingRules.Clean(
                readingGuard, ExperimentReadingRules.SaidWords(command.Said, command.FollowUpJson), command.Reading, ExperimentProtocolJson.PlanUnits(experiment!));
            var made = ExperimentObservationReading.Create(
                ExperimentReadingRules.ReadingIdOf(command.ObservationId), observation.Value, null, ExperimentReadingRules.Content(cleaned), command.ReadingStamp!, now);
            if (made.IsFailure)
            {
                return Result.Failure<ExperimentResult>(made.Error);
            }

            reading = made.Value;
        }

        await store.AddObservationAsync(observation.Value, reading, ct);
        return await ExperimentDoor.SaveAsync(
            repository, experiment!, observation.Value.Id, "ExperimentObservationAdded", command.Caller,
            new { experimentId = experiment!.Id, observationId = command.ObservationId, planItemId = command.PlanItemId, dayNumber = command.DayNumber, withReading = reading is not null, reviewed = observation.Value.ReviewedAtRecord },
            ct);
    }
}

/// <summary>
/// <c>experiment.observation.structure</c>: Sathi's later reading of an observation (the offline worker). The same <c>readingId</c> again is a
/// success; a different one when a reading exists is <see cref="ShramSafalErrors.ExperimentConflict"/>. The reading is unreviewed (P1).
/// </summary>
public sealed class StructureExperimentObservationHandler(
    IShramSafalRepository repository, IExperimentStore store, IEntitlementPolicy entitlementPolicy, IClock clock, IFisReadingGuard? readingGuard = null)
{
    public async Task<Result<ExperimentResult>> HandleAsync(StructureExperimentObservationCommand command, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(command);
        if (command.ReadingId == Guid.Empty || command.ObservationId == Guid.Empty || command.ExperimentId == Guid.Empty || command.Reading is null
            || command.Stamp is null || command.Caller is null || command.Caller.UserId == Guid.Empty)
        {
            return ExperimentDoor.Invalid();
        }

        var now = clock.UtcNow;
        var (experiment, observation, refusal) = await ExperimentDoor.LoadObservationAsync(
            repository, store, entitlementPolicy, command.ExperimentId, command.ObservationId, command.Caller.UserId, WriteKind.Record, now, ct);
        if (refusal is not null)
        {
            return Result.Failure<ExperimentResult>(refusal);
        }

        var existing = await store.GetReadingAsync(observation!.Id, ct);
        var cleaned = ExperimentReadingRules.Clean(
            readingGuard, ExperimentReadingRules.SaidWords(observation.Said, observation.FollowUpJson), command.Reading, ExperimentProtocolJson.PlanUnits(experiment!));
        var made = ExperimentObservationReading.Create(command.ReadingId, observation, existing, ExperimentReadingRules.Content(cleaned), command.Stamp, now);
        if (made.IsFailure)
        {
            return Result.Failure<ExperimentResult>(made.Error);
        }

        if (existing is not null)
        {
            return ExperimentDoor.Done(experiment!, existing.Id);
        }

        await store.AddReadingAsync(made.Value, ct);
        return await ExperimentDoor.SaveAsync(
            repository, experiment!, made.Value.Id, "ExperimentObservationStructured", command.Caller,
            new { experimentId = experiment!.Id, observationId = observation.Id, readingId = command.ReadingId, measurements = made.Value.MeasurementCount },
            ct);
    }
}

/// <summary>
/// <c>experiment.observation.review</c>: his review of an unreviewed observation, a row of its own. The latest review wins on read; <c>notThis</c> hides
/// the observation from readiness and the journey, and the row is kept.
/// </summary>
public sealed class ReviewExperimentObservationHandler(IShramSafalRepository repository, IExperimentStore store, IEntitlementPolicy entitlementPolicy, IClock clock)
{
    public async Task<Result<ExperimentResult>> HandleAsync(ReviewExperimentObservationCommand command, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(command);
        if (command.ReviewId == Guid.Empty || command.ObservationId == Guid.Empty || command.ExperimentId == Guid.Empty || command.Caller is null
            || command.Caller.UserId == Guid.Empty)
        {
            return ExperimentDoor.Invalid();
        }

        var now = clock.UtcNow;
        var (experiment, observation, refusal) = await ExperimentDoor.LoadObservationAsync(
            repository, store, entitlementPolicy, command.ExperimentId, command.ObservationId, command.Caller.UserId, WriteKind.Govern, now, ct);
        if (refusal is not null)
        {
            return Result.Failure<ExperimentResult>(refusal);
        }

        var review = ExperimentObservationReview.Create(
            command.ReviewId, observation!, command.Decision, command.Outcome, new UserId(command.Caller.UserId), ExperimentDoor.NotAfter(command.ReviewedAtUtc, now));
        if (review.IsFailure)
        {
            return Result.Failure<ExperimentResult>(review.Error);
        }

        await store.AddReviewAsync(review.Value, ct);
        return await ExperimentDoor.SaveAsync(
            repository, experiment!, review.Value.Id, "ExperimentObservationReviewed", command.Caller,
            new { experimentId = experiment!.Id, observationId = observation!.Id, reviewId = command.ReviewId, decision = command.Decision.ToString() },
            ct);
    }
}

/// <summary><c>experiment.close</c>: done or stopped, with his own closing words. The same <c>closeId</c> again is answered as saved.</summary>
public sealed class CloseExperimentHandler(IShramSafalRepository repository, IExperimentStore store, IEntitlementPolicy entitlementPolicy, IClock clock)
{
    public async Task<Result<ExperimentResult>> HandleAsync(CloseExperimentCommand command, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(command);
        if (command.CloseId == Guid.Empty || command.ExperimentId == Guid.Empty || command.Caller is null || command.Caller.UserId == Guid.Empty)
        {
            return ExperimentDoor.Invalid();
        }

        var now = clock.UtcNow;
        var (experiment, refusal) = await ExperimentDoor.LoadAsync(repository, store, entitlementPolicy, command.ExperimentId, command.Caller.UserId, WriteKind.Govern, now, null, ct);
        if (refusal is not null)
        {
            return Result.Failure<ExperimentResult>(refusal);
        }

        var replay = experiment!.CloseId == command.CloseId;
        var closed = experiment.Close(command.CloseId, command.Kind, command.Conclusion, command.ConclusionMode, command.Outcome, new UserId(command.Caller.UserId), now);
        if (closed.IsFailure)
        {
            return Result.Failure<ExperimentResult>(closed.Error);
        }

        if (replay)
        {
            return ExperimentDoor.Done(experiment, command.CloseId);
        }

        return await ExperimentDoor.SaveAsync(
            repository, experiment, command.CloseId, "ExperimentClosed", command.Caller,
            new { experimentId = experiment.Id, closeId = command.CloseId, kind = command.Kind.ToString(), outcome = command.Outcome.ToString(), phoneClosedAtUtc = command.ClosedAtUtc },
            ct);
    }
}

/// <summary>The steps every experiment handler shares: load, ask the gate and the entitlement, write the audit row and save.</summary>
internal static class ExperimentDoor
{
    internal static Result<ExperimentResult> Invalid() => Result.Failure<ExperimentResult>(ShramSafalErrors.InvalidCommand);

    internal static Result<ExperimentResult> Done(Experiment experiment, Guid id) =>
        Result.Success(new ExperimentResult(experiment.Id, id, experiment.Status, experiment.CurrentVersionNo));

    /// <summary>A phone's time, never later than the server's (a phone clock ahead never orders a row into the future).</summary>
    internal static DateTime NotAfter(DateTime phoneUtc, DateTime now)
    {
        var utc = phoneUtc.Kind == DateTimeKind.Utc ? phoneUtc : DateTime.SpecifyKind(phoneUtc, DateTimeKind.Utc);
        return utc == default || utc > now ? now : utc;
    }

    internal static async Task<Error?> OpenAsync(
        IShramSafalRepository repository, IEntitlementPolicy entitlementPolicy, Guid farmId, Guid plotId, Experiment? experiment, Guid userId, WriteKind kind,
        DateTime now, Guid? recordAuthorId, CancellationToken ct)
    {
        if (await ExperimentWriteGate.RefuseAsync(repository, farmId, plotId, experiment, userId, kind, now, ct, recordAuthorId) is { } refusal)
        {
            return refusal;
        }

        return await EntitlementGate.CheckErrorAsync(entitlementPolicy, new UserId(userId), new FarmId(farmId), PaidFeature.CreatePlot, ct);
    }

    internal static async Task<(Experiment? Experiment, Error? Refusal)> LoadAsync(
        IShramSafalRepository repository, IExperimentStore store, IEntitlementPolicy entitlementPolicy, Guid experimentId, Guid userId, WriteKind kind,
        DateTime now, Guid? recordAuthorId, CancellationToken ct)
    {
        var experiment = await store.GetAsync(experimentId, ct);
        if (experiment is null || experiment.Id != experimentId)
        {
            // Parked, never dropped: a change that reached the server before its create is retried by the phone (ExperimentNotFound).
            return (null, ShramSafalErrors.ExperimentNotFound);
        }

        var refusal = await OpenAsync(repository, entitlementPolicy, experiment.FarmId, experiment.PlotId, experiment, userId, kind, now, recordAuthorId, ct);
        return (refusal is null ? experiment : null, refusal);
    }

    internal static async Task<(Experiment? Experiment, ExperimentObservation? Observation, Error? Refusal)> LoadObservationAsync(
        IShramSafalRepository repository, IExperimentStore store, IEntitlementPolicy entitlementPolicy, Guid experimentId, Guid observationId, Guid userId,
        WriteKind kind, DateTime now, CancellationToken ct)
    {
        var experiment = await store.GetAsync(experimentId, ct);
        if (experiment is null || experiment.Id != experimentId)
        {
            return (null, null, ShramSafalErrors.ExperimentNotFound);
        }

        var observation = await store.GetObservationAsync(observationId, ct);
        if (observation is null || observation.Id != observationId || observation.ExperimentId != experiment.Id)
        {
            return (null, null, ShramSafalErrors.ExperimentObservationNotFound);
        }

        var refusal = await OpenAsync(repository, entitlementPolicy, experiment.FarmId, experiment.PlotId, experiment, userId, kind, now, observation.ByUserId, ct);
        return refusal is null ? (experiment, observation, null) : (null, null, refusal);
    }

    internal static async Task<Result<ExperimentResult>> NewVersionAsync(
        IShramSafalRepository repository, IExperimentStore store, Experiment experiment, Guid versionId, int baseVersionNo, ExperimentVersionKind kind,
        string protocolJson, string? changeNote, string? saidText, ExperimentCaller caller, DateTime now, string action, CancellationToken ct,
        string? placement = null)
    {
        var protocol = ExperimentProtocol.Create(protocolJson);
        if (protocol.IsFailure)
        {
            return Result.Failure<ExperimentResult>(protocol.Error);
        }

        var version = experiment.NewVersion(versionId, baseVersionNo, kind, protocol.Value, changeNote, saidText, null, new UserId(caller.UserId), now);
        if (version.IsFailure)
        {
            return Result.Failure<ExperimentResult>(version.Error);
        }

        await store.AddVersionAsync(version.Value, ct);
        return await SaveAsync(
            repository, experiment, version.Value.Id, action, caller,
            new { experimentId = experiment.Id, versionId, versionNo = version.Value.VersionNo, baseVersionNo, placement },
            ct);
    }

    internal static async Task<Result<ExperimentResult>> SaveAsync(
        IShramSafalRepository repository, Experiment experiment, Guid rowId, string action, ExperimentCaller caller, object payload, CancellationToken ct)
    {
        var role = await repository.GetUserRoleForFarmAsync(experiment.FarmId, caller.UserId, ct);
        await repository.AddAuditEventAsync(
            AuditEventFactory.Create(
                entityType: "Experiment",
                entityId: experiment.Id,
                action: action,
                actorUserId: caller.UserId,
                actorRole: role?.ToString() ?? "registrant",
                payload: payload,
                farmId: experiment.FarmId,
                clientCommandId: caller.ClientCommandId,
                appVersion: string.IsNullOrWhiteSpace(caller.ClientAppVersion) ? "unknown" : caller.ClientAppVersion,
                deviceId: string.IsNullOrWhiteSpace(caller.AuditDeviceId) ? "unknown" : caller.AuditDeviceId,
                ipHash: "sha256:unknown"),
            ct);
        await repository.SaveChangesAsync(ct);
        return Done(experiment, rowId);
    }
}

/// <summary>How a Sathi reading becomes the reading row: the number rule first, then its parts in their own columns.</summary>
internal static class ExperimentReadingRules
{
    // His words stay readable in the row (Devanagari kept as is, never escaped); the column is JSON text, never HTML.
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    /// <summary>
    /// The reading after the number rule (<see cref="IFisReadingGuard"/>). Without a guard (lane A not registered yet) nothing is trusted: no measurement
    /// and no Sathi line are kept (fail closed); what was seen and the follow-up stay.
    /// </summary>
    internal static FisReading Clean(IFisReadingGuard? guard, string said, FisReading reading, IReadOnlyCollection<string> planUnits) =>
        guard is null ? reading with { Measurements = [], SathiLine = null } : guard.Clean(said, reading, planUnits);

    /// <summary>
    /// HIS words for the number rule, the same ones Sathi read (<c>FisAiService</c>): his main words, then - on a line of its own - what he
    /// answered to Sathi's follow-up (<c>{question, answer, mode}</c>). Only the answer is his; the question is never counted. No follow-up,
    /// no answer, or one that cannot be read: his main words alone.
    /// </summary>
    internal static string SaidWords(string? said, string? followUpJson)
    {
        var words = said ?? string.Empty;
        if (string.IsNullOrWhiteSpace(followUpJson))
        {
            return words;
        }

        try
        {
            using var followUp = JsonDocument.Parse(followUpJson);
            return followUp.RootElement.ValueKind == JsonValueKind.Object
                && followUp.RootElement.TryGetProperty("answer", out var answer)
                && answer.ValueKind == JsonValueKind.String
                && !string.IsNullOrWhiteSpace(answer.GetString())
                    ? $"{words}\n{answer.GetString()}"
                    : words;
        }
        catch (JsonException)
        {
            System.Diagnostics.Activity.Current?.AddEvent(new System.Diagnostics.ActivityEvent("experiment.followup_unreadable"));
            return words;
        }
    }

    internal static ReadingContent Content(FisReading reading)
    {
        var measurements = reading.Measurements ?? [];
        return new ReadingContent(
            JsonSerializer.Serialize(measurements, Json),
            measurements.Count,
            string.IsNullOrWhiteSpace(reading.Seen) ? null : reading.Seen,
            string.IsNullOrWhiteSpace(reading.SathiLine) ? null : reading.SathiLine,
            reading.FollowUp is null ? null : JsonSerializer.Serialize(reading.FollowUp, Json));
    }

    /// <summary>
    /// The row id of the reading an observation brings with it (the add carries no reading id of its own): fixed by the observation id, so a replayed
    /// add makes the same row, and a later structure with its own readingId meets it as "already read" (conflict), never as a second reading.
    /// </summary>
    internal static Guid ReadingIdOf(Guid observationId)
    {
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes("fis-reading:" + observationId.ToString("D")));
        return new Guid(hash.AsSpan(0, 16));
    }
}

/// <summary>The few things the server reads from a protocol's JSON (FisDraft): the plan's units, and a new version's plan or objective.</summary>
internal static class ExperimentProtocolJson
{
    internal static IReadOnlyCollection<string> PlanUnits(Experiment experiment)
    {
        var current = experiment.Versions.OrderBy(v => v.VersionNo).LastOrDefault();
        if (current is null)
        {
            return [];
        }

        try
        {
            return JsonNode.Parse(current.ProtocolJson)?["plan"] is JsonArray plan
                ? plan.Select(p => (p as JsonObject)?["unit"]?.GetValue<string>()).Where(u => !string.IsNullOrWhiteSpace(u)).Select(u => u!).Distinct().ToList()
                : [];
        }
        catch (Exception e) when (e is JsonException or InvalidOperationException or FormatException)
        {
            return [];
        }
    }

    /// <summary>The first rule a confirmed draft breaks, or null: schema 1, criteria and a plan (unique ids) whose items name criteria of this draft.</summary>
    internal static string? DraftProblem(string draftJson)
    {
        try
        {
            if (JsonNode.Parse(draftJson) is not JsonObject draft
                || draft["protocolSchema"] is not JsonValue schema || !schema.TryGetValue<int>(out var number) || number != ExperimentProtocol.CurrentSchema)
            {
                return "ExperimentDraftSchema";
            }

            var criteria = Ids(draft["criteria"]);
            return criteria is null || Ids(draft["objectives"]) is null ? "ExperimentDraftIds" : PlanProblem(draft["plan"], criteria);
        }
        catch (Exception e) when (e is JsonException or InvalidOperationException or FormatException)
        {
            return "ExperimentDraftJson";
        }
    }

    /// <summary>The protocol with its plan replaced by <paramref name="planJson"/>, or null with the rule it breaks.</summary>
    internal static string? WithPlan(string protocolJson, string planJson, out string? problem)
    {
        try
        {
            var protocol = JsonNode.Parse(protocolJson) as JsonObject;
            var plan = JsonNode.Parse(planJson);
            var criteria = protocol is null ? null : Ids(protocol["criteria"]);
            problem = protocol is null || criteria is null ? "ExperimentProtocolJson" : PlanProblem(plan, criteria);
            if (problem is not null)
            {
                return null;
            }

            protocol!["plan"] = plan;
            return protocol.ToJsonString();
        }
        catch (Exception e) when (e is JsonException or InvalidOperationException or FormatException)
        {
            problem = "ExperimentPlanJson";
            return null;
        }
    }

    /// <summary>The protocol with one more objective (and its criterion, when one came), or null with the rule it breaks. An id already there is refused.</summary>
    internal static string? WithObjective(string protocolJson, string objectiveJson, string? criterionJson, out string? problem)
    {
        try
        {
            var protocol = JsonNode.Parse(protocolJson) as JsonObject;
            var objective = JsonNode.Parse(objectiveJson) as JsonObject;
            var criterion = criterionJson is null ? null : JsonNode.Parse(criterionJson) as JsonObject;
            if (protocol?["objectives"] is not JsonArray objectives || objective?["id"]?.GetValue<string>() is not { } objectiveId
                || (criterionJson is not null && criterion?["id"]?.GetValue<string>() is null))
            {
                problem = "ExperimentObjectiveJson";
                return null;
            }

            if (Ids(objectives)!.Contains(objectiveId) || objectives.Count >= 4)
            {
                problem = "ExperimentObjectiveId";
                return null;
            }

            objectives.Add(objective);
            if (criterion is not null)
            {
                if (protocol["criteria"] is not JsonArray criteria || Ids(criteria)!.Contains(criterion["id"]!.GetValue<string>()) || criteria.Count >= 6)
                {
                    problem = "ExperimentCriterionId";
                    return null;
                }

                criteria.Add(criterion);
            }

            problem = null;
            return protocol.ToJsonString();
        }
        catch (Exception e) when (e is JsonException or InvalidOperationException or FormatException)
        {
            problem = "ExperimentObjectiveJson";
            return null;
        }
    }

    private static string? PlanProblem(JsonNode? planNode, HashSet<string> criteria)
    {
        if (planNode is not JsonArray plan || plan.Count is < 1 or > 12)
        {
            return "ExperimentPlanSize";
        }

        var ids = Ids(plan);
        if (ids is null || ids.Count != plan.Count)
        {
            return "ExperimentPlanIds";
        }

        foreach (var item in plan)
        {
            if ((item as JsonObject)?["criteria"] is not JsonArray named || named.Count == 0
                || named.Any(c => c is not JsonValue v || !v.TryGetValue<string>(out var id) || !criteria.Contains(id)))
            {
                return "ExperimentPlanCriteria";
            }
        }

        return null;
    }

    /// <summary>The ids of an array of {id, ...} objects (unique), or null when it is not such an array.</summary>
    private static HashSet<string>? Ids(JsonNode? node)
    {
        if (node is not JsonArray array)
        {
            return null;
        }

        var ids = new HashSet<string>(StringComparer.Ordinal);
        foreach (var item in array)
        {
            if ((item as JsonObject)?["id"] is not JsonValue value || !value.TryGetValue<string>(out var id) || !ids.Add(id))
            {
                return null;
            }
        }

        return ids;
    }
}
