using AgriSync.BuildingBlocks.Analytics;
using AgriSync.SharedKernel.Contracts.Ids;

namespace AgriSync.Bootstrapper;

/// <summary>
/// Ops Phase 1 - <c>POST /telemetry/client-error</c>: the phone's error and crash reports (no auth, rate-limited by IP).
/// Moved out of Program.cs (11 Dec 2026) so its contract can be tested on its own.
/// </summary>
public static class ClientErrorTelemetryEndpoints
{
    /// <summary>A body larger than this is refused with 413 and nothing is stored (anonymous endpoint).</summary>
    public const int MaxBodyBytes = 4096;

    /// <summary>The longest message stored; a longer one is cut to this.</summary>
    public const int MaxStoredMessageChars = 1000;

    public static IEndpointRouteBuilder MapClientErrorTelemetry(this IEndpointRouteBuilder app)
    {
        var clientErrorCounts = new System.Collections.Concurrent.ConcurrentDictionary<string, (int count, DateTime window)>();

        app.MapPost("/telemetry/client-error", async (
            HttpContext ctx,
            IAnalyticsWriter analytics) =>
        {
            var ip = ctx.Connection.RemoteIpAddress?.ToString() ?? "unknown";
            var now = DateTime.UtcNow;
            var entry = clientErrorCounts.GetOrAdd(ip, _ => (0, now.AddMinutes(1)));
            if (now > entry.window)
                entry = (0, now.AddMinutes(1));
            if (entry.count >= 10)
                return Results.StatusCode(429);
            clientErrorCounts[ip] = (entry.count + 1, entry.window);

            // 11 Dec 2026 (pre-pilot gate, "trust"): the body is read here, never bound whole, so a hostile caller cannot
            // make an anonymous endpoint store an unbounded document. Over the cap: 413 and nothing stored.
            if (ctx.Request.ContentLength > MaxBodyBytes)
                return Results.StatusCode(StatusCodes.Status413PayloadTooLarge);
            var bytes = await ReadAtMostAsync(ctx.Request.Body, MaxBodyBytes + 1, ctx.RequestAborted);
            if (bytes.Length > MaxBodyBytes)
                return Results.StatusCode(StatusCodes.Status413PayloadTooLarge);

            string propsJson;
            try
            {
                propsJson = StoredProps(bytes);
            }
            catch (System.Text.Json.JsonException)
            {
                return Results.BadRequest();
            }

            var farmIdClaim = ctx.User.FindFirst("farm_id")?.Value
                           ?? ctx.User.FindFirst("farmId")?.Value;
            FarmId? farmId = null;
            if (farmIdClaim is not null && Guid.TryParse(farmIdClaim, out var fid))
                farmId = new FarmId(fid);

            await analytics.EmitAsync(new AnalyticsEvent(
                EventId: Guid.NewGuid(),
                EventType: AnalyticsEventType.ClientError,
                OccurredAtUtc: DateTime.UtcNow,
                ActorUserId: null,
                FarmId: farmId,
                OwnerAccountId: null,
                ActorRole: "client",
                Trigger: "browser",
                DeviceOccurredAtUtc: null,
                SchemaVersion: "v1",
                PropsJson: propsJson));

            return Results.NoContent();
        })
        .WithName("PostClientError")
        .WithTags("Telemetry")
        .AllowAnonymous();

        return app;
    }

    private static async Task<byte[]> ReadAtMostAsync(Stream body, int limit, CancellationToken ct)
    {
        using var buffer = new MemoryStream();
        var chunk = new byte[1024];
        int read;
        while (buffer.Length < limit && (read = await body.ReadAsync(chunk.AsMemory(0, (int)Math.Min(chunk.Length, limit - buffer.Length)), ct)) > 0)
        {
            buffer.Write(chunk, 0, read);
        }

        return buffer.ToArray();
    }

    /// <summary>
    /// Only the fields the phone sends (<c>ClientErrorReporter.ts</c>) are kept, each trimmed: type, endpoint, statusCode,
    /// latencyMs, message. Anything else a caller adds is dropped. Throws <see cref="System.Text.Json.JsonException"/> when
    /// the body is not a JSON object.
    /// </summary>
    private static string StoredProps(byte[] bytes)
    {
        using var doc = System.Text.Json.JsonDocument.Parse(bytes);
        var root = doc.RootElement;
        if (root.ValueKind != System.Text.Json.JsonValueKind.Object)
            throw new System.Text.Json.JsonException("client-error body must be a JSON object");

        var kept = new Dictionary<string, object?>();
        if (root.TryGetProperty("type", out var type) && type.ValueKind == System.Text.Json.JsonValueKind.String)
            kept["type"] = Cut(type.GetString(), 32);
        if (root.TryGetProperty("endpoint", out var endpoint) && endpoint.ValueKind == System.Text.Json.JsonValueKind.String)
            kept["endpoint"] = Cut(endpoint.GetString(), 300);
        if (root.TryGetProperty("statusCode", out var status) && status.TryGetInt32(out var statusCode))
            kept["statusCode"] = statusCode;
        if (root.TryGetProperty("latencyMs", out var latency) && latency.TryGetDouble(out var latencyMs))
            kept["latencyMs"] = latencyMs;
        if (root.TryGetProperty("message", out var message) && message.ValueKind == System.Text.Json.JsonValueKind.String)
            kept["message"] = Cut(message.GetString(), MaxStoredMessageChars);

        return System.Text.Json.JsonSerializer.Serialize(kept);
    }

    private static string? Cut(string? value, int max) =>
        value is null || value.Length <= max ? value : value[..max];
}
