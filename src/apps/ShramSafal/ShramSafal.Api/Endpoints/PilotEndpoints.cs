// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T3)
using AgriSync.BuildingBlocks.Audit;
using AgriSync.BuildingBlocks.Results;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using ShramSafal.Application.Admin.Ports;
using ShramSafal.Application.UseCases.Admin.PilotTeamRecords;
using ShramSafal.Domain.Organizations;

namespace ShramSafal.Api.Endpoints;

/// <summary>What the Team records form sends for one research event (the stored words of <c>PilotResearchWords</c>).</summary>
public sealed record AddPilotResearchEventRequest(
    Guid FarmId,
    DateOnly EventDate,
    string? Kind,
    bool AboutUse,
    DateOnly? WorkDay,
    string? Trigger,
    string? Assistance,
    int? JobsNoted,
    int? JobsFound,
    string? Part,
    int? TeamMinutes,
    string? Reason,
    string? Outcome,
    string? Helped,
    string? WhatHappened,
    string? FollowUp,
    Guid? ReplacesEventId,
    DateTime? InteractionAtUtc = null,
    Guid? RecordId = null,
    string? PersonRole = null,
    Guid? PersonUserId = null,
    string? Evidence = null,
    bool? UsedForDecision = null,
    bool? ReplacedNotebookMemoryOrCalls = null,
    Guid? FollowUpOwnerUserId = null,
    DateOnly? FollowUpDue = null);

/// <summary>
/// The pilot's team routes. <c>POST /admin/pilot/research-events</c> adds one research event (append-only; a correction is a
/// new row). Gates, in order: an admin seat (<see cref="AdminScopeHelper.ResolveOrDenyAsync"/>), write on tick
/// <c>visits.mine</c> (the founder holds it; a team member only once the founder ticks "my visits" for them), and a
/// Platform seat. A refused caller reaches no handler, so nothing is read or written.
/// <c>POST /admin/pilot/research-events/{id}/redact</c> is the privacy exception (final audit 3, correction 6): the FOUNDER alone
/// (Platform Owner) removes the free words of an event's whole correction chain, on the audited privileged path. The screens wait
/// for the picture approval (plan v2 T10, T11, T14).
/// </summary>
public static class PilotEndpoints
{
    public const string ResearchEventsRoute = "/admin/pilot/research-events";

    public static RouteGroupBuilder MapPilotEndpoints(this RouteGroupBuilder group)
    {
        group.MapPost(ResearchEventsRoute, async (
            HttpContext http,
            IEntitlementResolver resolver,
            AddPilotResearchEventHandler handler,
            AddPilotResearchEventRequest request,
            CancellationToken ct) =>
        {
            var scope = await AdminScopeHelper.ResolveOrDenyAsync(http, resolver, ct);
            if (scope is null) return Results.Empty;
            if (!await AdminScopeHelper.RequireWriteAsync(http, scope, ModuleKey.VisitsMine)) return Results.Empty;
            if (!await AdminScopeHelper.RequirePlatformSeatAsync(http, scope)) return Results.Empty;

            var actor = EndpointActorContext.TryGetUserId(http.User, out var id) ? id : Guid.Empty;
            var r = await handler.HandleAsync(new AddPilotResearchEventCommand(
                actor, request.FarmId, request.EventDate, request.Kind, request.AboutUse, request.WorkDay, request.Trigger,
                request.Assistance, request.JobsNoted, request.JobsFound, request.Part, request.TeamMinutes, request.Reason,
                request.Outcome, request.Helped, request.WhatHappened, request.FollowUp, request.ReplacesEventId)
            {
                InteractionAtUtc = request.InteractionAtUtc,
                RecordId = request.RecordId,
                PersonRole = request.PersonRole,
                PersonUserId = request.PersonUserId,
                Evidence = request.Evidence,
                UsedForDecision = request.UsedForDecision,
                ReplacedNotebookMemoryOrCalls = request.ReplacedNotebookMemoryOrCalls,
                FollowUpOwnerUserId = request.FollowUpOwnerUserId,
                FollowUpDue = request.FollowUpDue,
            }, ct);

            return r.IsSuccess
                ? Results.Json(r.Value, statusCode: StatusCodes.Status201Created)
                : ToErrorResult(r.Error);
        })
        .WithName("AddPilotResearchEvent");

        group.MapPost(ResearchEventsRoute + "/{id:guid}/redact", async (
            HttpContext http,
            IEntitlementResolver resolver,
            RedactPilotResearchEventHandler handler,
            Guid id,
            CancellationToken ct) =>
        {
            var scope = await AdminScopeHelper.ResolveOrDenyAsync(http, resolver, ct);
            if (scope is null) return Results.Empty;
            if (!await AdminScopeHelper.RequirePlatformAdminAsync(http, scope)) return Results.Empty;

            var actor = EndpointActorContext.TryGetUserId(http.User, out var userId) ? userId : Guid.Empty;
            var r = await handler.HandleAsync(new RedactPilotResearchEventCommand(actor, id), ct);
            return r.IsSuccess ? Results.Ok(r.Value) : ToErrorResult(r.Error);
        })
        .WithName("RedactPilotResearchEvent");

        return group;
    }

    private static IResult ToErrorResult(Error error)
        => ErrorCapture.Stamp(error, MapErrorResult(error));

    /// <summary>A refusal is <c>{ code, message }</c>, with the status its kind names (the control room's C17 shape).</summary>
    private static IResult MapErrorResult(Error error)
    {
        var body = new { code = error.Code, message = error.Description };
        return error.Kind switch
        {
            ErrorKind.Validation => Results.BadRequest(body),
            ErrorKind.NotFound => Results.NotFound(body),
            ErrorKind.Conflict => Results.Conflict(body),
            ErrorKind.Forbidden => Results.Json(body, statusCode: StatusCodes.Status403Forbidden),
            _ => Results.Problem(),
        };
    }
}
