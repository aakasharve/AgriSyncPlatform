// spec: plr-d10-redesign-real-integration-2026-10-25 — attachment upload under row-level security (4 Dec 2026).
//
// POST /shramsafal/attachments/{id}/upload through the real host (routes, authentication, authorization,
// TenantTransactionMiddleware, TenantConnectionInterceptor) on a real Postgres as agrisync_app (E3 first). The route sat on
// the middleware's skip list: no transaction and no tenant setting, so FORCE RLS on ssf.attachments hid the row from the
// route's own first read and it answered 404 AttachmentNotFound to EVERY caller, while GET /shramsafal/attachments/{id}
// answered 200. The photo rows here are made the way the phone makes them (/sync/push create_attachment). Proven:
//   - a member sends the bytes of a farm bill photo, a log photo, a receipt and a कामगार's own log photo: 200, the row is
//     Finalized, the audit row names him and the farm, and the same bytes download;
//   - another farm's person (both directions) and a paused member are answered exactly as for a made-up id; nothing changes;
//   - a member from whom the record is kept (its audience, or his plots) is refused 403 and nothing changes, and the same
//     person is served once it is his again; the person who took a photo still sends his own.
using System;
using System.Collections.Generic;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text.Json;
using System.Threading.Tasks;
using FluentAssertions;
using Npgsql;
using ShramSafal.Sync.IntegrationTests.Memberships;
using Xunit;
using Xunit.Abstractions;

namespace ShramSafal.Sync.IntegrationTests.Tenancy;

[Trait("Category", "RequiresPostgres")]
public sealed class AttachmentUploadFarmScopeRealPostgresTests(ITestOutputHelper output) : RoleScopedFarm(output)
{
    private static readonly Guid FarmBPhoto = Guid.Parse("3d0b4000-0000-4000-8000-000000000001");
    private static readonly Guid SecondPlot = Guid.Parse("3d0b4000-0000-4000-8000-000000000002");
    private static readonly Guid MukadamPhotoOnOwnerLog = Guid.Parse("3d0b4000-0000-4000-8000-000000000003");

    private static readonly byte[] Jpeg = [0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01, 0x02, 0x03];

    private const string NotFoundCode = "ShramSafal.AttachmentNotFound";

    [Theory]
    [InlineData("farm-photo")]
    [InlineData("log-photo")]
    [InlineData("receipt")]
    [InlineData("worker-own-log-photo")]
    public async Task A_member_sends_the_bytes_of_a_photo_and_the_server_keeps_them(string photo)
    {
        await AssertAppRoleIsNotVacuousAsync();
        var (user, id) = photo switch
        {
            "farm-photo" => (Owner, FarmPhoto),
            "log-photo" => (Owner, OwnerLogPhoto),
            "receipt" => (Owner, Receipt),
            _ => (Worker, WorkerLogPhoto),
        };

        // The row the phone made is there and readable to him: what follows is about the upload door alone.
        using (var read = await SendAsync(HttpMethod.Get, $"/shramsafal/attachments/{id}", user))
        {
            read.StatusCode.Should().Be(HttpStatusCode.OK, await read.Content.ReadAsStringAsync());
        }

        var (status, body) = await UploadAsync(user, id);

        status.Should().Be(HttpStatusCode.OK, body);
        JsonDocument.Parse(body).RootElement.GetProperty("status").GetString().Should().Be("Finalized");
        (await RowAsync(id)).Should().Be(("Finalized", (long?)Jpeg.Length), "the bytes are kept on the server");
        (await UploadAuditsAsync(id)).Should().Equal([(user, FarmA)], "one audit row, naming him and the farm");

        using var download = await SendAsync(HttpMethod.Get, $"/shramsafal/attachments/{id}/download", user);
        download.StatusCode.Should().Be(HttpStatusCode.OK);
        (await download.Content.ReadAsByteArrayAsync()).Should().Equal(Jpeg);
    }

    [Fact]
    public async Task Another_farms_person_and_a_paused_member_are_answered_as_for_a_made_up_photo_and_nothing_changes()
    {
        await AssertAppRoleIsNotVacuousAsync();
        await PushAppliedAsync(OwnerB, "create_attachment", "upload-farmb-photo", PhotoRow(FarmBPhoto, FarmB, FarmBLog));

        var madeUp = await UploadAsync(Owner, Guid.NewGuid());
        madeUp.Status.Should().Be(HttpStatusCode.NotFound, madeUp.Body);
        ErrorOf(madeUp.Body).Should().Be(NotFoundCode);

        foreach (var (caller, id) in new[]
                 {
                     (OwnerB, FarmPhoto), (OwnerB, OwnerLogPhoto), (OwnerB, Receipt), (Owner, FarmBPhoto), (Paused, OwnerLogPhoto),
                 })
        {
            var (status, body) = await UploadAsync(caller, id);

            status.Should().Be(HttpStatusCode.NotFound, "{0} has no access to the farm of {1}: {2}", caller, id, body);
            ErrorOf(body).Should().Be(NotFoundCode, "no hint that the photo exists");
            (await RowAsync(id)).Should().Be(("Pending", (long?)null), "nothing of it changed");
            (await UploadAuditsAsync(id)).Should().BeEmpty();
        }

        // Control: the same rows take their own farm's bytes, so the refusals above were not a dead route.
        var own = await UploadAsync(OwnerB, FarmBPhoto);
        own.Status.Should().Be(HttpStatusCode.OK, own.Body);
        (await UploadAuditsAsync(FarmBPhoto)).Should().Equal([(OwnerB, FarmB)]);
        var ours = await UploadAsync(Owner, OwnerLogPhoto);
        ours.Status.Should().Be(HttpStatusCode.OK, ours.Body);
    }

    [Fact]
    public async Task A_member_the_record_is_kept_from_cannot_send_bytes_into_its_photo_but_the_taker_sends_his_own()
    {
        await AssertAppRoleIsNotVacuousAsync();
        await PushAppliedAsync(Mukadam, "create_attachment", "upload-mukadam-photo", PhotoRow(MukadamPhotoOnOwnerLog, FarmA, OwnerLog));
        await SetLogAudienceAsync(OwnerLog, "OnlyMe");

        foreach (var caller in new[] { CoOwner, Mukadam })
        {
            var (status, body) = await UploadAsync(caller, OwnerLogPhoto);
            status.Should().Be(HttpStatusCode.Forbidden, "the record is kept from {0}: {1}", caller, body);
        }

        (await RowAsync(OwnerLogPhoto)).Should().Be(("Pending", (long?)null));
        (await UploadAuditsAsync(OwnerLogPhoto)).Should().BeEmpty();

        // He took this one before the record was kept from him: its bytes still reach the server (PRV fix pass 3, item 7).
        var his = await UploadAsync(Mukadam, MukadamPhotoOnOwnerLog);
        his.Status.Should().Be(HttpStatusCode.OK, his.Body);

        // Control: the same person and the same photo, once the record is the team's again.
        await SetLogAudienceAsync(OwnerLog, "Team");
        var again = await UploadAsync(CoOwner, OwnerLogPhoto);
        again.Status.Should().Be(HttpStatusCode.OK, again.Body);
    }

    [Fact]
    public async Task A_member_who_does_not_cover_the_records_plot_cannot_send_bytes_into_its_photo()
    {
        await AssertAppRoleIsNotVacuousAsync();
        await ExecOnSuperuserAsync("""
            INSERT INTO ssf.plots ("Id", farm_id, name, area_in_acres, created_at_utc, modified_at_utc)
            VALUES (@plot, @farm, 'प्लॉट A2', 1.0, NOW(), NOW());
            """, ("plot", SecondPlot), ("farm", FarmA));
        await SetPlotScopeAsync(Mukadam, "ChosenPlots", SecondPlot);

        var (status, body) = await UploadAsync(Mukadam, OwnerLogPhoto);

        status.Should().Be(HttpStatusCode.Forbidden, "the owner's record is on a plot he does not cover: {0}", body);
        (await RowAsync(OwnerLogPhoto)).Should().Be(("Pending", (long?)null));
        (await UploadAuditsAsync(OwnerLogPhoto)).Should().BeEmpty();

        // Control: the same person and the same photo, once he covers every plot.
        await SetPlotScopeAsync(Mukadam, "AllPlots");
        var again = await UploadAsync(Mukadam, OwnerLogPhoto);
        again.Status.Should().Be(HttpStatusCode.OK, again.Body);
    }

    // ── Doors ────────────────────────────────────────────────────────────────────────────

    /// <summary>The phone's own upload request: one multipart part called <c>file</c>.</summary>
    private async Task<(HttpStatusCode Status, string Body)> UploadAsync(Guid user, Guid attachmentId)
    {
        using var form = new MultipartFormDataContent();
        var file = new ByteArrayContent(Jpeg);
        file.Headers.ContentType = new MediaTypeHeaderValue("image/jpeg");
        form.Add(file, "file", "photo.jpg");
        using var request = new HttpRequestMessage(HttpMethod.Post, $"/shramsafal/attachments/{attachmentId}/upload") { Content = form };
        using var response = await SendRequestAsync(request, user);
        return (response.StatusCode, await response.Content.ReadAsStringAsync());
    }

    private static string? ErrorOf(string body) => JsonDocument.Parse(body).RootElement.GetProperty("error").GetString();

    private static Dictionary<string, object?> PhotoRow(Guid id, Guid farm, Guid log) => new()
    {
        ["attachmentId"] = id,
        ["farmId"] = farm,
        ["linkedEntityId"] = log,
        ["linkedEntityType"] = "DailyLog",
        ["fileName"] = "photo.jpg",
        ["mimeType"] = "image/jpeg",
    };

    private Task SetLogAudienceAsync(Guid log, string audience) =>
        PushAppliedAsync(Owner, "set_record_audience", $"upload-audience-{audience}-{Guid.NewGuid():N}", new Dictionary<string, object?>
        {
            ["recordKind"] = "DailyLog",
            ["recordId"] = log,
            ["audience"] = audience,
            ["selectedUserIds"] = Array.Empty<Guid>(),
            ["changedAtUtc"] = DateTime.UtcNow.ToString("O"),
        });

    private async Task SetPlotScopeAsync(Guid person, string scope, params Guid[] plots)
    {
        using var response = await SendAsync(HttpMethod.Put, $"/shramsafal/farms/{FarmA}/memberships/{person}/plot-scope", Owner,
            new { plotScope = scope, plotIds = plots.Length == 0 ? null : plots });
        response.StatusCode.Should().Be(HttpStatusCode.OK, await response.Content.ReadAsStringAsync());
    }

    // ── Ground truth, read as superuser ──────────────────────────────────────────────────

    private async Task<(string Status, long? Size)> RowAsync(Guid attachmentId)
    {
        await using var db = new NpgsqlConnection(SuperuserConn);
        await db.OpenAsync();
        await using var command = db.CreateCommand();
        command.CommandText = """SELECT status, size_bytes FROM ssf.attachments WHERE "Id" = @id""";
        command.Parameters.AddWithValue("id", attachmentId);
        await using var reader = await command.ExecuteReaderAsync();
        (await reader.ReadAsync()).Should().BeTrue("attachment {0} exists", attachmentId);
        return (reader.GetString(0), reader.IsDBNull(1) ? null : reader.GetInt64(1));
    }

    private async Task<IReadOnlyList<(Guid Actor, Guid Farm)>> UploadAuditsAsync(Guid attachmentId)
    {
        await using var db = new NpgsqlConnection(SuperuserConn);
        await db.OpenAsync();
        await using var command = db.CreateCommand();
        command.CommandText = "SELECT actor_user_id, farm_id FROM ssf.audit_events WHERE entity_id = @id AND action = 'UploadedAndFinalized'";
        command.Parameters.AddWithValue("id", attachmentId);
        await using var reader = await command.ExecuteReaderAsync();
        var rows = new List<(Guid, Guid)>();
        while (await reader.ReadAsync())
        {
            rows.Add((reader.GetGuid(0), reader.GetGuid(1)));
        }

        return rows;
    }
}
