using System.Security.Claims;
using System.Globalization;
using System.Text.Json;
using AgriSync.BuildingBlocks.Analytics;
using AgriSync.BuildingBlocks.Results;
using Microsoft.Extensions.Logging;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.UseCases.Sync.PullSyncChanges;
using ShramSafal.Application.UseCases.Sync.PushSyncBatch;

namespace ShramSafal.Api.Endpoints;

public static class SyncEndpoints
{
    public static IEndpointRouteBuilder MapSyncEndpoints(this IEndpointRouteBuilder endpoints)
    {
        var group = endpoints
            .MapGroup("/sync")
            .WithTags("Sync")
            .RequireAuthorization();

        group.MapPost("/push", async (
            SyncPushRequest request,
            HttpContext httpContext,
            ClaimsPrincipal user,
            PushSyncBatchHandler handler,
            CancellationToken ct) =>
        {
            if (!EndpointActorContext.TryGetUserId(user, out var actorUserId))
            {
                return Results.Unauthorized();
            }

            var actorRole = EndpointActorContext.GetActorRole(user);
            var mutations = request.Mutations ?? [];
            // spec: D-184 / audit F04 — a batch over the cap is refused here, before a single payload is cloned or
            // handed on (the handler asks the same question for any caller that does not come through this route).
            if (mutations.Count > PushSyncBatchHandler.MaxMutationsPerBatch)
            {
                return ToErrorResult(ShramSafal.Domain.Common.ShramSafalErrors.SyncBatchTooLarge);
            }

            // Sub-plan 02 Task 11: forward the X-App-Version header into the
            // command so the handler can reject mutations that require a
            // newer client than the one talking to us.
            var appVersion = httpContext.Request.Headers["X-App-Version"].FirstOrDefault();
            var command = new PushSyncBatchCommand(
                request.DeviceId,
                actorUserId,
                actorRole,
                mutations
                    .Select(m => new PushSyncMutationCommand(
                        m.ClientCommandId ?? m.ClientRequestId,
                        m.MutationType,
                        m.Payload.Clone()))
                    .ToList(),
                AppVersion: string.IsNullOrWhiteSpace(appVersion) ? null : appVersion);

            var result = await handler.HandleAsync(command, ct);
            if (!result.IsSuccess)
            {
                return ToErrorResult(result.Error);
            }

            // RG5 (Rulebook §4.1 — Observability). This endpoint answers 200
            // even when it refused some of the farmer's mutations, and that
            // wire contract is deliberately NOT being changed here: APK v1.0.7
            // in the field reads 200 as "batch handled, inspect per-mutation
            // status", and P11 old-client compatibility is already NOT_PROVEN
            // for this cutover. Changing the status code would be a real
            // regression, so the rejection is surfaced out-of-band instead:
            // the count is stamped for RequestObservabilityMiddleware, which
            // writes an api.error row into analytics.events — the same rail it
            // already uses for 5xx and critical 4xx. The per-mutation detail
            // (which mutation, which error code) is logged by
            // PushSyncBatchHandler; this stamp is the request-level signal.
            var rejectedCount = result.Value.Results.Count(
                r => string.Equals(r.Status, PushSyncBatchHandler.RejectedStatus, StringComparison.Ordinal));
            if (rejectedCount > 0)
            {
                httpContext.Items[RequestObservabilityKeys.RejectedWorkItemCount] = rejectedCount;
                httpContext.Items[RequestObservabilityKeys.RejectedWorkReason] = "sync.mutation_rejected";

                // ADR 0027 D3 — the count says how many saves were refused;
                // the codes say what was refused. Stamped only, never added
                // to the response (P11).
                var rejectedCodes = DistinctRejectedCodes(result.Value.Results);
                if (rejectedCodes.Length > 0)
                {
                    httpContext.Items[RequestObservabilityKeys.RejectedWorkCodes] = rejectedCodes;
                }

                // Pilot plan v2 T8 (D-154): which items were refused, so the control room can name the farm and see
                // whether the same change was accepted later. Ids and codes only; stamped, never in the response (P11).
                var refusedItems = RefusedItems(mutations, result.Value.Results);
                if (refusedItems.Count > 0)
                {
                    httpContext.Items[RequestObservabilityKeys.RejectedWorkItemList] = refusedItems;
                }
            }

            return Results.Ok(result.Value);
        })
        .WithName("PushSyncBatch");

        group.MapGet("/pull", async (
            HttpContext httpContext,
            string? since,
            string? farms,
            string? scheduleFormat,
            string? farmSetup,
            string? seenBy,
            string? people,
            string? experiments,
            ClaimsPrincipal user,
            ILoggerFactory loggerFactory,
            PullSyncChangesHandler handler,
            CancellationToken ct) =>
        {
            if (!EndpointActorContext.TryGetUserId(user, out var actorUserId))
            {
                return Results.Unauthorized();
            }

            DateTime cursor;
            try
            {
                cursor = ParseSinceCursor(since);
            }
            catch (FormatException ex)
            {
                loggerFactory
                    .CreateLogger("ShramSafal.Api.Endpoints.SyncEndpoints")
                    .LogWarning(ex, "Invalid sync cursor received for /sync/pull. Raw since value: {Since}", since);

                return Results.BadRequest(new
                {
                    error = "ShramSafal.InvalidSyncCursor",
                    message = "Invalid sync cursor. Expected ISO 8601 UTC (for example, 2026-03-12T10:30:00Z)."
                });
            }

            // lane MU-3 fix 1 (F9) — the farms the phone holds (comma-separated ids; optional, additive). An
            // unreadable id is ignored, never refused: an older phone sends none and must keep working (P11).
            // Fix 2 (N5): no `farms` at all (1.0.17) stays null — "said nothing" — and is never read as "holds none of
            // them"; an EMPTY `farms=` is a phone that holds no farm (everything purged, or a fresh install).
            List<Guid>? heldFarmIds = farms is null
                ? null
                : farms
                    .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                    .Select(raw => Guid.TryParse(raw, out var id) ? id : Guid.Empty)
                    .Where(id => id != Guid.Empty)
                    .Distinct()
                    .Take(PullSyncChangesHandler.MaxHeldFarms)
                    .ToList();

            // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (slice 1) - `scheduleFormat=2`: the schedule format the phone can read. A QUERY
            // parameter (no new header, so CORS is untouched), read leniently like `farms`: an unreadable value says nothing and never refuses the pull.
            // spec: plr-d10 repair D-9 - `farmSetup=1`: the phone asks for the farm's setup (water sources, motors, power times, machines, plot water).
            // A QUERY parameter for the same reason (CORS untouched) and read as leniently; a phone that does not ask is never sent the key.
            // spec: plr-d10 pilot lane IDENT (S3) - `people=1`: the phone asks for each people row's names in both scripts and the face it may see.
            // The same lenient reader; a phone that does not ask gets its people rows exactly as before.
            var result = await handler.HandleAsync(
                new PullSyncChangesQuery(
                    cursor, actorUserId, heldFarmIds, PullSyncChangesQuery.ParseScheduleFormat(scheduleFormat),
                    PullSyncChangesQuery.ParseScheduleFormat(farmSetup),
                    // pilot lane PERM - `seenBy=1`: the phone asks for each farm's name-free "who sees this". A QUERY parameter (CORS untouched), read as
                    // leniently; a phone that does not ask is never sent the key.
                    PullSyncChangesQuery.ParseScheduleFormat(seenBy),
                    PullSyncChangesQuery.ParseScheduleFormat(people),
                    // FIS Task S5 - `experiments=1`: the phone asks for its experiments (शेतीतील प्रयोग). The same lenient reader; never a key otherwise.
                    ExperimentsFormat: PullSyncChangesQuery.ParseScheduleFormat(experiments)),
                ct);
            if (!result.IsSuccess)
            {
                return ToErrorResult(result.Error);
            }

            // Sub-plan 03 Task 10: surface degraded components as the
            // X-Degraded response header (comma-separated component
            // names) so frontend SDK / proxy logs can detect partial
            // data without parsing the body. The body itself also
            // carries DegradedComponents (with Description + ErrorCode)
            // for richer UI rendering.
            var payload = result.Value!;
            if (payload.DegradedComponents is { Count: > 0 } components)
            {
                httpContext.Response.Headers["X-Degraded"] =
                    string.Join(",", components.Select(c => c.ComponentName));
            }
            return Results.Ok(payload);
        })
        .WithName("PullSyncChanges")
        .WithSummary("Pull sync changes since an ISO 8601 UTC cursor, or 0 for a full sync.");

        return endpoints;
    }

    /// <summary>
    /// ADR 0027 D3 — the error codes a refused sync save records: the
    /// <c>ErrorCode</c> of every result whose <c>Status</c> is
    /// <see cref="PushSyncBatchHandler.RejectedStatus"/>, nulls skipped, each
    /// code once, ordinal-sorted, at most ten. Codes only — a result's
    /// <c>ErrorMessage</c> can carry interpolated text and is never read here.
    /// </summary>
    public static string[] DistinctRejectedCodes(IEnumerable<SyncMutationResultDto> results) =>
        results
            .Where(r => string.Equals(r.Status, PushSyncBatchHandler.RejectedStatus, StringComparison.Ordinal))
            .Select(r => r.ErrorCode)
            .OfType<string>()
            .Distinct(StringComparer.Ordinal)
            .Order(StringComparer.Ordinal)
            .Take(10)
            .ToArray();

    /// <summary>
    /// spec: trusted-control-room-2026-11-20 (pilot plan v2 T8, D-154). One <see cref="RejectedWorkItem"/> per result whose
    /// <c>Status</c> is <see cref="PushSyncBatchHandler.RejectedStatus"/>, in order, at most
    /// <see cref="RejectedWorkItem.MaxPerRequest"/>: the result's client request id and error code, and the farm the
    /// change's own payload names. The handler answers exactly one result per change, in the order sent, so result
    /// <c>i</c> is change <c>i</c>; when the counts differ, or the ids do not match, no farm is taken (null, never a guess).
    /// Only the payload's <c>farmId</c> is read, as <c>PushSyncBatchHandler</c>'s rejection log does; nothing else of the
    /// payload, and never a result's <c>ErrorMessage</c>.
    /// </summary>
    public static IReadOnlyList<RejectedWorkItem> RefusedItems(
        IReadOnlyList<SyncPushMutationRequest> mutations, IReadOnlyList<SyncMutationResultDto> results)
    {
        ArgumentNullException.ThrowIfNull(mutations);
        ArgumentNullException.ThrowIfNull(results);

        var aligned = mutations.Count == results.Count;
        var items = new List<RejectedWorkItem>();
        for (var i = 0; i < results.Count && items.Count < RejectedWorkItem.MaxPerRequest; i++)
        {
            var result = results[i];
            if (!string.Equals(result.Status, PushSyncBatchHandler.RejectedStatus, StringComparison.Ordinal))
            {
                continue;
            }

            Guid? farmId = null;
            if (aligned)
            {
                var sent = mutations[i];
                var sentId = (sent.ClientCommandId ?? sent.ClientRequestId)?.Trim();
                if (string.Equals(sentId, result.ClientRequestId?.Trim(), StringComparison.Ordinal))
                {
                    farmId = FarmIdOf(sent.Payload);
                }
            }

            items.Add(new RejectedWorkItem(
                RejectedWorkItem.SafeId(result.ClientRequestId),
                farmId,
                RejectedWorkItem.SafeId(result.ErrorCode)));
        }

        return items;
    }

    private static Guid? FarmIdOf(JsonElement payload) =>
        payload.ValueKind == JsonValueKind.Object
        && payload.TryGetProperty("farmId", out var farm)
        && farm.ValueKind == JsonValueKind.String
        && farm.TryGetGuid(out var id)
        && id != Guid.Empty
            ? id
            : null;

    private static IResult ToErrorResult(Error error)
        => ErrorCapture.Stamp(error, MapErrorResult(error));

    private static IResult MapErrorResult(Error error)
    {
        if (error.Code.EndsWith("Forbidden", StringComparison.Ordinal))
        {
            return Results.Forbid();
        }

        // spec: D-184 / audit F04 — "too big" is its own answer, with the code in the body, so a caller can tell it from a
        // malformed request without reading words.
        if (error.Code == ShramSafal.Domain.Common.ShramSafalErrors.SyncBatchTooLarge.Code)
        {
            return Results.Json(
                new { error = error.Code, message = error.Description },
                statusCode: StatusCodes.Status413PayloadTooLarge);
        }

        return error.Code.EndsWith("NotFound", StringComparison.Ordinal)
            ? Results.NotFound(new { error = error.Code, message = error.Description })
            : Results.BadRequest(new { error = error.Code, message = error.Description });
    }

    private static DateTime ParseSinceCursor(string? rawSince)
    {
        if (string.IsNullOrWhiteSpace(rawSince) || rawSince.Trim() == "0")
        {
            return DateTime.UnixEpoch;
        }

        if (DateTime.TryParseExact(
                rawSince.Trim(),
                ["o", "yyyy-MM-ddTHH:mm:ss.fffffffZ", "yyyy-MM-ddTHH:mm:ssZ"],
                CultureInfo.InvariantCulture,
                DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal,
                out var parsed))
        {
            return parsed;
        }

        throw new FormatException($"Invalid sync cursor format: '{rawSince}'. Expected ISO 8601 UTC (e.g., 2026-03-12T10:30:00Z).");
    }
}

public sealed record SyncPushRequest(
    string DeviceId,
    IReadOnlyList<SyncPushMutationRequest> Mutations);

public sealed record SyncPushMutationRequest(
    string ClientRequestId,
    string? ClientCommandId,
    string MutationType,
    JsonElement Payload);
