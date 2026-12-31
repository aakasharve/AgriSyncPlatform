using System.Security.Claims;
using System.Text.Json;
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Results;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Routing;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Services;
using ShramSafal.Application.UseCases.Experiments;
using ShramSafal.Domain.Common;
using ShramSafal.Infrastructure.AI.Fis;

namespace ShramSafal.Api.Endpoints;

// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task A3) - the three प्रयोग साथी routes. Shapes: sync-contract/schemas/fis-api.zod.ts.

/// <summary>The body of <c>POST /shramsafal/fis/questions</c> (<c>FisQuestionsRequest</c>).</summary>
public sealed record FisQuestionsRequestDto(
    Guid FarmId, Guid PlotId, Guid? CropCycleId, string? IdeaText, string? IdeaMode, string? VarietyHint, string? Language);

/// <summary>The body of <c>POST /shramsafal/fis/draft</c> (<c>FisDraftRequest</c>).</summary>
public sealed record FisDraftRequestDto(
    Guid FarmId, Guid PlotId, Guid? CropCycleId, Guid ExperimentId, string? IdeaText, string? StartKind, string? ExperimentType,
    IReadOnlyList<FisQuestion>? Questions, IReadOnlyList<FisAnswer>? Answers, string? Language);

/// <summary>The body of <c>POST /shramsafal/fis/observation</c> (<c>FisObservationRequest</c>).</summary>
public sealed record FisObservationRequestDto(
    Guid FarmId, Guid ExperimentId, Guid ObservationId, string? Said, string? SaidMode, FisPlanItem? DueItem, IReadOnlyList<FisCriterion>? Criteria,
    string? DesignKind, FisFollowUpAnswer? FollowUpAnswer, string? Language);

/// <summary>
/// <c>POST /shramsafal/fis/questions</c>, <c>/fis/draft</c> and <c>/fis/observation</c>: signed in, rate-limited as AI. Each route first opens the
/// caller's farm scope (<see cref="RouteFarmScope"/>: a signed-in request names no farm of its own, so without it the first farm read fails closed
/// under row security), then asks the farm's experiment rules (<see cref="ExperimentWriteGate"/>, <see cref="ExperimentReadRule"/>), then the farm's
/// AI entitlement. Sathi being down is never an error: the questions come from the bank and a draft or reading is pending, both 200.
/// <list type="bullet">
/// <item>questions: the start rule on a plot of this farm (D-208), with no experiment yet; the plot's running experiments he may read go to the match
/// (D-209a).</item>
/// <item>draft: an experiment already on the server must be on this farm and plot and readable by him; one not synced yet needs the start rule on a
/// plot of this farm.</item>
/// <item>observation: the experiment must exist and he must be allowed to record on its plot.</item>
/// </list>
/// </summary>
public static class FisEndpoints
{
    private const int MaxText = 2000;

    // The contract shapes keep every key, nulls included (zod .nullable() fields are required keys).
    private static readonly JsonSerializerOptions ContractJson = new(JsonSerializerDefaults.Web);

    public static RouteGroupBuilder MapFisEndpoints(this RouteGroupBuilder group)
    {
        group.MapPost("/fis/questions", QuestionsAsync).WithName("FisQuestions").RequireAuthorization().RequireRateLimiting("ai");
        group.MapPost("/fis/draft", DraftAsync).WithName("FisDraft").RequireAuthorization().RequireRateLimiting("ai");
        group.MapPost("/fis/observation", ObservationAsync).WithName("FisObservation").RequireAuthorization().RequireRateLimiting("ai");
        return group;
    }

    public static async Task<IResult> QuestionsAsync(
        [FromBody] FisQuestionsRequestDto body,
        ClaimsPrincipal user,
        [FromServices] IFisAiService ai,
        [FromServices] FisContextBuilder context,
        [FromServices] ICallerFarmTenantScope farmScope,
        [FromServices] IShramSafalRepository repository,
        [FromServices] IAiStreamEntitlementCheck entitlement,
        [FromServices] IClock clock,
        CancellationToken ct)
    {
        if (!EndpointActorContext.TryGetUserId(user, out var userId))
        {
            return Results.Unauthorized();
        }

        if (body.FarmId == Guid.Empty || body.PlotId == Guid.Empty || body.CropCycleId == Guid.Empty || !IsText(body.IdeaText, 1, MaxText) ||
            body.IdeaMode is not ("voice" or "typed") || body.Language is not ("mr" or "en") || body.VarietyHint is { Length: > 80 })
        {
            return Invalid("farmId, plotId, ideaText (1-2000), ideaMode (voice|typed) and language (mr|en) are required.");
        }

        var refusal = await RouteFarmScope.OpenAsync(farmScope, body.FarmId, userId, ct)
            ?? await ExperimentWriteGate.RefuseAsync(repository, body.FarmId, body.PlotId, null, userId, WriteKind.Start, clock.UtcNow, ct)
            ?? await RefusePlotNotOnFarmAsync(repository, body.FarmId, body.PlotId, ct)
            ?? await entitlement.CheckAsync(body.FarmId, userId, ct);
        if (refusal is not null)
        {
            return ErrorResult(refusal);
        }

        var running = await context.RunningAsync(body.FarmId, body.PlotId, userId, ct);
        var result = await ai.QuestionsAsync(
            new FisQuestionsInput(
                body.FarmId, body.PlotId, body.CropCycleId, userId, body.IdeaText!, body.IdeaMode!, body.VarietyHint, body.Language!, running),
            ct);

        return Results.Json(new
        {
            experimentType = result.ExperimentType,
            typeLabel = result.TypeLabel,
            typeEn = result.TypeEn,
            understood = new { change = result.UnderstoodChange, expectation = result.UnderstoodExpectation },
            known = result.Known,
            match = result.Match is { } m ? new { experimentId = m.ExperimentId, reason = m.Reason } : null,
            matchChecked = result.MatchChecked,
            questions = result.Questions,
            source = result.Source,
            promptVersion = result.Stamp?.PromptVersion,
            promptHash = result.Stamp?.PromptHash,
            model = result.Stamp?.Model,
        }, ContractJson);
    }

    public static async Task<IResult> DraftAsync(
        [FromBody] FisDraftRequestDto body,
        ClaimsPrincipal user,
        [FromServices] IFisAiService ai,
        [FromServices] IExperimentStore experiments,
        [FromServices] ICallerFarmTenantScope farmScope,
        [FromServices] IShramSafalRepository repository,
        [FromServices] IAiStreamEntitlementCheck entitlement,
        [FromServices] IClock clock,
        CancellationToken ct)
    {
        if (!EndpointActorContext.TryGetUserId(user, out var userId))
        {
            return Results.Unauthorized();
        }

        if (body.FarmId == Guid.Empty || body.PlotId == Guid.Empty || body.ExperimentId == Guid.Empty || body.CropCycleId == Guid.Empty ||
            !IsText(body.IdeaText, 1, MaxText) || body.StartKind is not ("now" or "started") || !FisQuestionBank.IsType(body.ExperimentType) ||
            body.Language is not ("mr" or "en") || body.Questions is { Count: > 7 } || body.Answers is { Count: > 7 } ||
            body.Questions?.All(IsSound) == false || body.Answers?.All(IsSound) == false)
        {
            return Invalid("farmId, plotId, experimentId, ideaText, startKind, experimentType and language are required; at most 7 questions and answers.");
        }

        if (await RouteFarmScope.OpenAsync(farmScope, body.FarmId, userId, ct) is { } closed)
        {
            return ErrorResult(closed);
        }

        var now = clock.UtcNow;
        var experiment = await experiments.GetAsync(body.ExperimentId, ct);
        Error? refusal;
        if (experiment is null)
        {
            // Not synced yet: he is still creating it, so the start rule on the plot he named.
            refusal = await ExperimentWriteGate.RefuseAsync(repository, body.FarmId, body.PlotId, null, userId, WriteKind.Start, now, ct)
                ?? await RefusePlotNotOnFarmAsync(repository, body.FarmId, body.PlotId, ct);
        }
        else if (experiment.FarmId.Value != body.FarmId || experiment.PlotId != body.PlotId)
        {
            refusal = ShramSafalErrors.Forbidden;
        }
        else
        {
            var scope = FarmReadScope.Of(body.FarmId, await repository.GetFarmAccessForUserAsync(body.FarmId, userId, ct), now);
            refusal = scope is not null && ExperimentReadRule.MayReadHeader(scope, experiment) ? null : ShramSafalErrors.Forbidden;
        }

        refusal ??= await entitlement.CheckAsync(body.FarmId, userId, ct);
        if (refusal is not null)
        {
            return ErrorResult(refusal);
        }

        var result = await ai.DraftAsync(
            new FisDraftInput(
                body.FarmId, body.PlotId, body.CropCycleId, body.ExperimentId, userId, body.IdeaText!, body.StartKind!, body.ExperimentType!,
                body.Questions ?? [], body.Answers ?? [], body.Language!),
            ct);

        return Results.Json(new
        {
            draft = result.Draft,
            source = result.Source,
            retryAfterSeconds = result.RetryAfterSeconds,
            promptVersion = result.Stamp?.PromptVersion,
            promptHash = result.Stamp?.PromptHash,
            model = result.Stamp?.Model,
        }, ContractJson);
    }

    public static async Task<IResult> ObservationAsync(
        [FromBody] FisObservationRequestDto body,
        ClaimsPrincipal user,
        [FromServices] IFisAiService ai,
        [FromServices] IExperimentStore experiments,
        [FromServices] ICallerFarmTenantScope farmScope,
        [FromServices] IShramSafalRepository repository,
        [FromServices] IAiStreamEntitlementCheck entitlement,
        [FromServices] IClock clock,
        CancellationToken ct)
    {
        if (!EndpointActorContext.TryGetUserId(user, out var userId))
        {
            return Results.Unauthorized();
        }

        if (body.FarmId == Guid.Empty || body.ExperimentId == Guid.Empty || body.ObservationId == Guid.Empty || !IsText(body.Said, 0, MaxText) ||
            body.SaidMode is not ("voice" or "typed" or "photoOnly") || body.DesignKind is not ("comparative" or "exploratory") ||
            body.Language is not ("mr" or "en") || body.Criteria is { Count: > 12 } || body.Criteria?.All(IsSound) == false ||
            (body.DueItem is { } dueItem && !IsSound(dueItem)) || (body.FollowUpAnswer is { } answered && !IsSound(answered)))
        {
            return Invalid("farmId, experimentId, observationId, said, saidMode, designKind and language are required.");
        }

        if (await RouteFarmScope.OpenAsync(farmScope, body.FarmId, userId, ct) is { } closed)
        {
            return ErrorResult(closed);
        }

        var experiment = await experiments.GetAsync(body.ExperimentId, ct);
        if (experiment is null || experiment.FarmId.Value != body.FarmId)
        {
            return ErrorResult(ShramSafalErrors.ExperimentNotFound);
        }

        var refusal = await ExperimentWriteGate.RefuseAsync(
                          repository, body.FarmId, experiment.PlotId, experiment, userId, WriteKind.Record, clock.UtcNow, ct)
                      ?? await entitlement.CheckAsync(body.FarmId, userId, ct);
        if (refusal is not null)
        {
            return ErrorResult(refusal);
        }

        var result = await ai.ObservationAsync(
            new FisObservationInput(
                body.FarmId, body.ExperimentId, body.ObservationId, userId, body.Said ?? string.Empty, body.SaidMode!, body.DueItem, body.Criteria ?? [],
                body.DesignKind!, body.FollowUpAnswer, body.Language!),
            ct);

        return Results.Json(new
        {
            reading = result.Reading,
            source = result.Source,
            promptVersion = result.Stamp?.PromptVersion,
            promptHash = result.Stamp?.PromptHash,
            model = result.Stamp?.Model,
        }, ContractJson);
    }

    /// <summary>The plot he named is one of this farm's: a seat on every plot "covers" any id, so the plot itself is read.</summary>
    private static async Task<Error?> RefusePlotNotOnFarmAsync(IShramSafalRepository repository, Guid farmId, Guid plotId, CancellationToken ct) =>
        await repository.GetPlotByIdAsync(plotId, ct) is { } plot && plot.FarmId.Value == farmId ? null : ShramSafalErrors.PlotNotFound;

    private static bool IsText(string? text, int min, int max) => text is not null && text.Trim().Length >= min && text.Length <= max;

    // The lengths of fis-api.zod.ts on the nested shapes, so no request grows Sathi's input past what a phone can send.
    private static bool IsSound(FisQuestion? q) => q is { Key.Length: > 0 and <= 24, Text.Length: > 0 and <= 120 };

    private static bool IsSound(FisAnswer? a) =>
        a is { Key.Length: > 0 and <= 24, Text.Length: <= 600, Mode: "voice" or "typed" or "chip" or "unknown" or "skip" or "auto" };

    private static bool IsSound(FisCriterion? c) => c is { Id.Length: > 0 and <= 3, Text.Length: > 0 and <= 200 };

    private static bool IsSound(FisPlanItem item) =>
        item is { What.Length: > 0 and <= 80, How.Length: <= 200, Unit.Length: > 0 and <= 20, Evidence.Count: > 0 and <= 4 };

    private static bool IsSound(FisFollowUpAnswer a) =>
        a is { Question.Length: > 0 and <= 120, Text.Length: <= 600, Mode: "voice" or "typed" or "chip" or "unknown" or "skip" };

    private static IResult Invalid(string message) =>
        Results.BadRequest(new { error = "ShramSafal.InvalidCommand", message });

    // The control room's error capture (go-live observability, joined 10 Dec): the refusal is stamped for the request's
    // record; the answer itself is exactly what it was.
    private static IResult ErrorResult(Error error)
        => ErrorCapture.Stamp(error, MapErrorResult(error));

    private static IResult MapErrorResult(Error error)
    {
        var body = new { error = error.Code, message = error.Description };
        return error.Kind switch
        {
            ErrorKind.NotFound => Results.NotFound(body),
            ErrorKind.Validation => Results.BadRequest(body),
            ErrorKind.Unauthenticated => Results.Json(body, statusCode: StatusCodes.Status401Unauthorized),
            ErrorKind.Conflict => Results.Conflict(body),
            _ => Results.Json(body, statusCode: StatusCodes.Status403Forbidden),
        };
    }
}
