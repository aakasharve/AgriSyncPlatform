// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T3)
using AgriSync.BuildingBlocks.Audit;
using AgriSync.BuildingBlocks.Results;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using ShramSafal.Application.Admin.Ports;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using ShramSafal.Application.UseCases.Admin.PilotTeamRecords;
using ShramSafal.Domain.ControlRoom;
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
/// What a team member sends to take (<c>open</c>), close (<c>done</c>) or drop (<c>dropped</c>) one Today item (plan v2 T15). The
/// owner is a person of the team (<c>ownerPersonId</c>) or the founder (<c>ownerIsFounder</c> true, <c>ownerPersonId</c> null; the
/// CTO's decision of 15 Dec).
/// </summary>
public sealed record AddPilotActionRequest(
    string? ItemKey,
    Guid? FarmId,
    Guid? OwnerPersonId,
    DateOnly? DueDate,
    string? Status,
    string? Resolution,
    bool OwnerIsFounder = false);

/// <summary>
/// What a team member sends for one monthly pilot cost (plan v2 T13): the month (any day of it), the kind (<c>technology</c>,
/// <c>team_time</c>, <c>visits_and_travel</c>), whole rupees, whether it is a one-off research cost, a note, and the row it corrects.
/// </summary>
public sealed record AddPilotMonthlyCostRequest(
    DateOnly? Month,
    string? Kind,
    long? Rupees,
    bool OneOffResearch,
    string? Note,
    Guid? ReplacesCostId);

/// <summary>
/// What a team member sends for one farm's starting profile (plan v2 T17): the farm, the India day it was taken, the farmer's yes
/// or no (<c>farmerSaidYes</c>; with a no every answer stays empty), the answers in the farmer's own short words, and the row it
/// corrects.
/// </summary>
public sealed record AddPilotFarmProfileRequest(
    Guid FarmId,
    DateOnly? RecordedOn,
    bool? FarmerSaidYes,
    string? AgeGroup,
    string? PhoneComfort,
    string? ReadingComfortAndLanguage,
    string? MainCropAndStage,
    string? PlotsUsed,
    string? LabourDependency,
    string? RecordsKeptBefore,
    string? WhoManagesTheFarm,
    string? NetworkAtTheFarm,
    string? WhyTheyTriedIt,
    Guid? ReplacesProfileId);

/// <summary>
/// What a team member sends for one voice check (plan v2 T18): the India day, whose recording (<c>team_test</c>; <c>farmer</c> is
/// refused until the legal check approves the consent notice) and a short label for it (never the sound), the speech and
/// understanding models with versions and the prompt version as typed, what was said and what the app got, the plot, workers,
/// amount and money each <c>right</c>, <c>wrong</c> or <c>not_said</c>, the kind of miss, the wait in seconds, the cost units, and
/// the row it corrects.
/// </summary>
public sealed record AddPilotVoiceCheckRequest(
    DateOnly? CheckedOn,
    string? RecordingFrom,
    string? RecordingLabel,
    string? SpeechModel,
    string? SpeechModelVersion,
    string? UnderstandingModel,
    string? UnderstandingModelVersion,
    string? PromptVersion,
    string? WhatWasSaid,
    string? WhatTheAppGot,
    string? Plot,
    string? Workers,
    string? Amount,
    string? Money,
    string? KindOfMiss,
    decimal? WaitSeconds,
    decimal? CostUnits,
    Guid? ReplacesCheckId);

/// <summary>
/// What a team member types for one change (plan v2 T19): the build fields (each optional: a change with no app build, such as a
/// server setting, has none), the India day it reached farmers, what we hoped to improve, the part of the app affected (a research
/// event part word), what we saw, and the row it replaces. A row that replaces one added from a manifest sends only our fields.
/// </summary>
public sealed record AddPilotChangeRequest(
    string? AppVersion,
    long? VersionCode,
    string? GitSha,
    string? BuiltAtUtc,
    string? BuildMode,
    IReadOnlyDictionary<string, bool>? Flags,
    string? VoiceModel,
    string? SortingModel,
    string? PromptVersion,
    DateOnly? ReachedFarmersOn,
    string? HopedToImprove,
    string? PartAffected,
    string? WhatWeSaw,
    Guid? ReplacesChangeId);

/// <summary>
/// The pilot's team routes. <c>POST /admin/pilot/research-events</c> adds one research event (append-only; a correction is a
/// new row). Gates, in order: an admin seat (<see cref="AdminScopeHelper.ResolveOrDenyAsync"/>), write on tick
/// <c>visits.mine</c> (the founder holds it; a team member only once the founder ticks "my visits" for them), and a
/// Platform seat. A refused caller reaches no handler, so nothing is read or written.
/// <c>POST /admin/pilot/research-events/{id}/redact</c> is the privacy exception (final audit 3, correction 6): the FOUNDER alone
/// (Platform Owner) removes the free words of an event's whole correction chain, on the audited privileged path. The screens wait
/// for the picture approval (plan v2 T10, T11, T14).
/// <c>POST /admin/pilot/actions</c> (T15) takes, closes or drops one Today item: each call adds one row to the item's history,
/// nothing is updated or deleted. Same gates as the research events.
/// <c>POST /admin/pilot/costs</c> (T13) adds one monthly pilot cost: each call adds one row (a correction names the row it
/// replaces, which stays), nothing is updated or deleted. Same gates as the research events. No form yet (T14).
/// <c>POST /admin/pilot/profiles</c> (T17) adds one farm starting profile: each call adds one row (a correction names the row it
/// replaces, which stays). Same gates as the research events; the farm must be a pilot farm, confirmed through the farm page's
/// audited one-farm read. No form yet (T14).
/// <c>POST /admin/pilot/voice-checks</c> (T18) adds one voice check of a team test recording: each call adds one row (a correction
/// names the row it replaces, which stays). Same gates as the research events; no farm and no voice try is read. No form yet (T14).
/// <c>POST /admin/pilot/changes</c> (T19) adds one change typed by the team, and <c>POST /admin/pilot/changes/from-manifest</c> one from
/// an app build's <c>release-manifest.json</c> sent as it is (its keys exactly; its fields land as given). "What we saw" comes later as
/// a row that replaces. Same gates; no farm is read. No form yet (T14).
/// </summary>
public static class PilotEndpoints
{
    public const string ResearchEventsRoute = "/admin/pilot/research-events";
    public const string ActionsRoute = "/admin/pilot/actions";
    public const string CostsRoute = "/admin/pilot/costs";
    public const string ProfilesRoute = "/admin/pilot/profiles";
    public const string VoiceChecksRoute = "/admin/pilot/voice-checks";
    public const string ChangesRoute = "/admin/pilot/changes";
    public const string ChangesFromManifestRoute = "/admin/pilot/changes/from-manifest";
    public const string OverviewRoute = "/admin/pilot/overview";
    public const string FarmRoute = "/admin/pilot/farms/{farmId:guid}";

    /// <summary>The Team records page's read lists: one route per kind, <c>/admin/pilot/team-records/{kind}</c> (T14).</summary>
    public const string TeamRecordsRoute = "/admin/pilot/team-records";

    /// <summary>The team people for the Today owner picker: id, display name and whether it is the caller's own row (T14).</summary>
    public const string TeamPeopleRoute = TeamRecordsRoute + "/people";

    /// <summary>The current pilot farms for the Team records farm pickers: farm ids only (T14, decision A of 15 Dec).</summary>
    public const string TeamFarmsRoute = TeamRecordsRoute + "/farms";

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

        // spec: trusted-control-room-2026-11-20 (pilot plan v2 T15) - take, close or drop one Today item; one new row each time.
        group.MapPost(ActionsRoute, async (
            HttpContext http,
            IEntitlementResolver resolver,
            AddPilotActionHandler handler,
            AddPilotActionRequest request,
            CancellationToken ct) =>
        {
            var scope = await AdminScopeHelper.ResolveOrDenyAsync(http, resolver, ct);
            if (scope is null) return Results.Empty;
            if (!await AdminScopeHelper.RequireWriteAsync(http, scope, ModuleKey.VisitsMine)) return Results.Empty;
            if (!await AdminScopeHelper.RequirePlatformSeatAsync(http, scope)) return Results.Empty;

            var actor = EndpointActorContext.TryGetUserId(http.User, out var id) ? id : Guid.Empty;
            var r = await handler.HandleAsync(new AddPilotActionCommand(
                actor, request.ItemKey, request.FarmId, request.OwnerPersonId, request.DueDate, request.Status, request.Resolution,
                request.OwnerIsFounder), ct);

            return r.IsSuccess
                ? Results.Json(r.Value, statusCode: StatusCodes.Status201Created)
                : ToErrorResult(r.Error);
        })
        .WithName("AddPilotAction");

        // spec: trusted-control-room-2026-11-20 (pilot plan v2 T13) - one monthly pilot cost; the T15 gates, in the same order.
        group.MapPost(CostsRoute, async (
            HttpContext http,
            IEntitlementResolver resolver,
            AddPilotMonthlyCostHandler handler,
            AddPilotMonthlyCostRequest request,
            CancellationToken ct) =>
        {
            var scope = await AdminScopeHelper.ResolveOrDenyAsync(http, resolver, ct);
            if (scope is null) return Results.Empty;
            if (!await AdminScopeHelper.RequireWriteAsync(http, scope, ModuleKey.VisitsMine)) return Results.Empty;
            if (!await AdminScopeHelper.RequirePlatformSeatAsync(http, scope)) return Results.Empty;

            var actor = EndpointActorContext.TryGetUserId(http.User, out var id) ? id : Guid.Empty;
            var r = await handler.HandleAsync(new AddPilotMonthlyCostCommand(
                actor, request.Month, request.Kind, request.Rupees, request.OneOffResearch, request.Note, request.ReplacesCostId), ct);

            return r.IsSuccess
                ? Results.Json(r.Value, statusCode: StatusCodes.Status201Created)
                : ToErrorResult(r.Error);
        })
        .WithName("AddPilotMonthlyCost");

        // spec: trusted-control-room-2026-11-20 (pilot plan v2 T17) - one farm starting profile; the T15 gates, in the same order.
        group.MapPost(ProfilesRoute, async (
            HttpContext http,
            IEntitlementResolver resolver,
            AddPilotFarmProfileHandler handler,
            AddPilotFarmProfileRequest request,
            CancellationToken ct) =>
        {
            var scope = await AdminScopeHelper.ResolveOrDenyAsync(http, resolver, ct);
            if (scope is null) return Results.Empty;
            if (!await AdminScopeHelper.RequireWriteAsync(http, scope, ModuleKey.VisitsMine)) return Results.Empty;
            if (!await AdminScopeHelper.RequirePlatformSeatAsync(http, scope)) return Results.Empty;

            var actor = EndpointActorContext.TryGetUserId(http.User, out var id) ? id : Guid.Empty;
            var r = await handler.HandleAsync(new AddPilotFarmProfileCommand(
                actor, request.FarmId, request.RecordedOn, request.FarmerSaidYes,
                new PilotFarmProfileAnswers(
                    request.AgeGroup, request.PhoneComfort, request.ReadingComfortAndLanguage, request.MainCropAndStage,
                    request.PlotsUsed, request.LabourDependency, request.RecordsKeptBefore, request.WhoManagesTheFarm,
                    request.NetworkAtTheFarm, request.WhyTheyTriedIt),
                request.ReplacesProfileId), ct);

            return r.IsSuccess
                ? Results.Json(r.Value, statusCode: StatusCodes.Status201Created)
                : ToErrorResult(r.Error);
        })
        .WithName("AddPilotFarmProfile");

        // spec: trusted-control-room-2026-11-20 (pilot plan v2 T18) - one voice check of a team test recording; the T15 gates, in the
        // same order.
        group.MapPost(VoiceChecksRoute, async (
            HttpContext http,
            IEntitlementResolver resolver,
            AddPilotVoiceCheckHandler handler,
            AddPilotVoiceCheckRequest request,
            CancellationToken ct) =>
        {
            var scope = await AdminScopeHelper.ResolveOrDenyAsync(http, resolver, ct);
            if (scope is null) return Results.Empty;
            if (!await AdminScopeHelper.RequireWriteAsync(http, scope, ModuleKey.VisitsMine)) return Results.Empty;
            if (!await AdminScopeHelper.RequirePlatformSeatAsync(http, scope)) return Results.Empty;

            var actor = EndpointActorContext.TryGetUserId(http.User, out var id) ? id : Guid.Empty;
            var r = await handler.HandleAsync(new AddPilotVoiceCheckCommand(
                actor, request.CheckedOn, request.RecordingFrom, request.RecordingLabel, request.SpeechModel, request.SpeechModelVersion,
                request.UnderstandingModel, request.UnderstandingModelVersion, request.PromptVersion, request.WhatWasSaid,
                request.WhatTheAppGot, request.Plot, request.Workers, request.Amount, request.Money, request.KindOfMiss,
                request.WaitSeconds, request.CostUnits, request.ReplacesCheckId), ct);

            return r.IsSuccess
                ? Results.Json(r.Value, statusCode: StatusCodes.Status201Created)
                : ToErrorResult(r.Error);
        })
        .WithName("AddPilotVoiceCheck");

        // spec: trusted-control-room-2026-11-20 (pilot plan v2 T19) - one change typed by the team; the T15 gates, in the same order.
        group.MapPost(ChangesRoute, async (
            HttpContext http,
            IEntitlementResolver resolver,
            AddPilotChangeHandler handler,
            AddPilotChangeRequest request,
            CancellationToken ct) =>
        {
            var scope = await AdminScopeHelper.ResolveOrDenyAsync(http, resolver, ct);
            if (scope is null) return Results.Empty;
            if (!await AdminScopeHelper.RequireWriteAsync(http, scope, ModuleKey.VisitsMine)) return Results.Empty;
            if (!await AdminScopeHelper.RequirePlatformSeatAsync(http, scope)) return Results.Empty;

            var actor = EndpointActorContext.TryGetUserId(http.User, out var id) ? id : Guid.Empty;
            var r = await handler.HandleAsync(new AddPilotChangeCommand(
                actor, request.AppVersion, request.VersionCode, request.GitSha, request.BuiltAtUtc, request.BuildMode, request.Flags,
                request.VoiceModel, request.SortingModel, request.PromptVersion, request.ReachedFarmersOn, request.HopedToImprove,
                request.PartAffected, request.WhatWeSaw, request.ReplacesChangeId), ct);

            return r.IsSuccess
                ? Results.Json(r.Value, statusCode: StatusCodes.Status201Created)
                : ToErrorResult(r.Error);
        })
        .WithName("AddPilotChange");

        // spec: trusted-control-room-2026-11-20 (pilot plan v2 T19) - one change from an app build's release-manifest.json, sent as it
        // is: read as raw JSON so a key the file should not have, or a switch that is not true or false, is refused with its own code
        // (never dropped by a typed binder). The T15 gates, in the same order.
        group.MapPost(ChangesFromManifestRoute, async (
            HttpContext http,
            IEntitlementResolver resolver,
            AddPilotChangeHandler handler,
            [Microsoft.AspNetCore.Mvc.FromBody] System.Text.Json.JsonElement manifest,
            CancellationToken ct) =>
        {
            var scope = await AdminScopeHelper.ResolveOrDenyAsync(http, resolver, ct);
            if (scope is null) return Results.Empty;
            if (!await AdminScopeHelper.RequireWriteAsync(http, scope, ModuleKey.VisitsMine)) return Results.Empty;
            if (!await AdminScopeHelper.RequirePlatformSeatAsync(http, scope)) return Results.Empty;

            var actor = EndpointActorContext.TryGetUserId(http.User, out var id) ? id : Guid.Empty;
            var r = await handler.HandleAsync(new AddPilotChangeFromManifestCommand(actor, manifest), ct);

            return r.IsSuccess
                ? Results.Json(r.Value, statusCode: StatusCodes.Status201Created)
                : ToErrorResult(r.Error);
        })
        .WithName("AddPilotChangeFromManifest");

        // spec: trusted-control-room-2026-11-20 (pilot plan v2 T10) - the Pilot Overview, counted live on each load. The Company
        // MIS read gates: read on tick metrics.nsm (also held by FPO owners), then a Platform seat; the handler re-checks before
        // reading anything. No CacheOutput (each load writes one cross-farm audit row). A part the database refuses makes its
        // boxes say why; it never answers 500 for the whole page.
        group.MapGet(OverviewRoute, async (
            HttpContext http,
            IEntitlementResolver resolver,
            GetPilotOverviewHandler handler,
            CancellationToken ct) =>
        {
            var scope = await AdminScopeHelper.ResolveOrDenyAsync(http, resolver, ct);
            if (scope is null) return Results.Empty;
            if (!await AdminScopeHelper.RequireReadAsync(http, scope, ModuleKey.MetricsNsm)) return Results.Empty;
            if (!await AdminScopeHelper.RequirePlatformSeatAsync(http, scope)) return Results.Empty;

            var actor = EndpointActorContext.TryGetUserId(http.User, out var id) ? id : Guid.Empty;
            var r = await handler.HandleAsync(new GetPilotOverviewQuery(actor, scope.IsPlatformSeat), ct);
            return r.IsSuccess ? Results.Ok(r.Value) : ToErrorResult(r.Error);
        })
        .WithName("GetPilotOverview");

        // spec: trusted-control-room-2026-11-20 (pilot plan v2 T16, T11) - the pilot block of the farm research page, for one
        // farm. The overview's gates, in the same order; the handler re-checks the seat before reading anything. Counted live on
        // each load (once any pilot code is redeemed, each load writes one cross-farm audit row naming the farm); a part the
        // database refuses makes its lines say why, never a 500 for the whole block.
        group.MapGet(FarmRoute, async (
            Guid farmId,
            HttpContext http,
            IEntitlementResolver resolver,
            GetPilotFarmHandler handler,
            CancellationToken ct) =>
        {
            var scope = await AdminScopeHelper.ResolveOrDenyAsync(http, resolver, ct);
            if (scope is null) return Results.Empty;
            if (!await AdminScopeHelper.RequireReadAsync(http, scope, ModuleKey.MetricsNsm)) return Results.Empty;
            if (!await AdminScopeHelper.RequirePlatformSeatAsync(http, scope)) return Results.Empty;

            var actor = EndpointActorContext.TryGetUserId(http.User, out var id) ? id : Guid.Empty;
            var r = await handler.HandleAsync(new GetPilotFarmQuery(actor, scope.IsPlatformSeat, farmId), ct);
            return r.IsSuccess ? Results.Ok(r.Value) : ToErrorResult(r.Error);
        })
        .WithName("GetPilotFarm");

        // spec: trusted-control-room-2026-11-20 (pilot plan v2 T14) - the Team records page's read lists, one route per kind
        // (research-events, actions, costs, profiles, voice-checks, changes): every row, current and corrected, newest first, at most
        // the newest 200 with the total beside it; and the team people for the Today owner picker. The overview's gates, in the same
        // order; the handler re-checks the seat before reading anything. Staff tables read on the request's own context; no farm
        // row is read, so no cross-farm audit row is written. The pilot farms for the farm pickers (decision A of 15 Dec) are the
        // one exception: ids only, through the overview's own pilot-farm read (its one audited cross-farm read).
        MapTeamRead(group, TeamRecordsRoute + "/" + PilotTeamRecordList.ResearchEvents, "GetPilotTeamResearchEvents",
            (h, q, ct) => h.ResearchEventsAsync(q, ct));
        MapTeamRead(group, TeamRecordsRoute + "/" + PilotTeamRecordList.Actions, "GetPilotTeamActions",
            (h, q, ct) => h.ActionsAsync(q, ct));
        MapTeamRead(group, TeamRecordsRoute + "/" + PilotTeamRecordList.Costs, "GetPilotTeamCosts",
            (h, q, ct) => h.CostsAsync(q, ct));
        MapTeamRead(group, TeamRecordsRoute + "/" + PilotTeamRecordList.Profiles, "GetPilotTeamProfiles",
            (h, q, ct) => h.ProfilesAsync(q, ct));
        MapTeamRead(group, TeamRecordsRoute + "/" + PilotTeamRecordList.VoiceChecks, "GetPilotTeamVoiceChecks",
            (h, q, ct) => h.VoiceChecksAsync(q, ct));
        MapTeamRead(group, TeamRecordsRoute + "/" + PilotTeamRecordList.Changes, "GetPilotTeamChanges",
            (h, q, ct) => h.ChangesAsync(q, ct));
        MapTeamRead(group, TeamPeopleRoute, "GetPilotTeamPeople", (h, q, ct) => h.PeopleAsync(q, ct));
        MapTeamRead<GetPilotTeamFarmsHandler, PilotTeamFarmsDto>(group, TeamFarmsRoute, "GetPilotTeamFarms", (h, q, ct) => h.HandleAsync(q, ct));

        return group;
    }

    /// <summary>
    /// One read route of the Team records page with the Pilot Overview's gates, in its order: an admin seat, read on tick
    /// <c>metrics.nsm</c>, then a Platform seat. A refused caller reaches no handler, so nothing is read.
    /// </summary>
    private static void MapTeamRead<T>(
        RouteGroupBuilder group,
        string route,
        string name,
        Func<GetPilotTeamRecordsHandler, GetPilotTeamRecordsQuery, CancellationToken, Task<Result<T>>> read) =>
        MapTeamRead<GetPilotTeamRecordsHandler, T>(group, route, name, read);

    private static void MapTeamRead<THandler, T>(
        RouteGroupBuilder group,
        string route,
        string name,
        Func<THandler, GetPilotTeamRecordsQuery, CancellationToken, Task<Result<T>>> read)
        where THandler : class
    {
        group.MapGet(route, async (
            HttpContext http,
            IEntitlementResolver resolver,
            THandler handler,
            CancellationToken ct) =>
        {
            var scope = await AdminScopeHelper.ResolveOrDenyAsync(http, resolver, ct);
            if (scope is null) return Results.Empty;
            if (!await AdminScopeHelper.RequireReadAsync(http, scope, ModuleKey.MetricsNsm)) return Results.Empty;
            if (!await AdminScopeHelper.RequirePlatformSeatAsync(http, scope)) return Results.Empty;

            var actor = EndpointActorContext.TryGetUserId(http.User, out var id) ? id : Guid.Empty;
            var r = await read(handler, new GetPilotTeamRecordsQuery(actor, scope.IsPlatformSeat), ct);
            return r.IsSuccess ? Results.Ok(r.Value) : ToErrorResult(r.Error);
        })
        .WithName(name);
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
