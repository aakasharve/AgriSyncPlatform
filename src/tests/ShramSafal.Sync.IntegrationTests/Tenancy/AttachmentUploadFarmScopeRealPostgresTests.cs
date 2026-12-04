// spec: plr-d10-redesign-real-integration-2026-10-25 — attachment upload under row-level security (4 Dec 2026).
//
// POST /shramsafal/attachments/{id}/upload through the real host (routes, authentication, authorization,
// TenantTransactionMiddleware, TenantConnectionInterceptor) on a real Postgres as agrisync_app (E3 first). The route sat on
// the middleware's skip list: no transaction and no tenant setting, so FORCE RLS on ssf.attachments hid the row from the
// route's own first read and it answered 404 AttachmentNotFound to EVERY caller, while GET /shramsafal/attachments/{id}
// answered 200. The photo rows here are made the way the phone makes them (/sync/push create_attachment). Proven:
//   - the person who made a photo's row sends its bytes (a farm bill photo, a log photo, a receipt, a कामगार's own log
//     photo, a मुकादम's own bill though he sees no money): 200, Finalized, the audit row names him, the same bytes download;
//   - nobody else may (review B001, CTO ruling 4 Dec 2026), whatever he may read: 403, nothing changed, nothing stored;
//   - another farm's person (both directions) and anyone whose seat is not Active are answered as for a made-up id;
//   - a finalized photo takes no second file, and of two uploads of one pending photo at once only one is kept (B003).
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text.Json;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Npgsql;
using ShramSafal.Infrastructure.Storage;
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
    private static readonly Guid OwnerBill = Guid.Parse("3d0b4000-0000-4000-8000-000000000004");
    private static readonly Guid MukadamBill = Guid.Parse("3d0b4000-0000-4000-8000-000000000005");

    private static readonly byte[] Jpeg = [0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01, 0x02, 0x03];

    private const string NotFoundCode = "ShramSafal.AttachmentNotFound";
    private const string FinalizedCode = "ShramSafal.AttachmentAlreadyFinalized";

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
        (await DownloadAsync(user, id)).Should().Equal(Jpeg);
    }

    [Fact]
    public async Task Another_farms_person_and_a_paused_member_are_answered_as_for_a_made_up_photo_and_nothing_changes()
    {
        await AssertAppRoleIsNotVacuousAsync();
        await PushAppliedAsync(OwnerB, "create_attachment", "upload-farmb-photo", PhotoRow(FarmBPhoto, FarmB, FarmBLog, "DailyLog"));

        var madeUp = await UploadAsync(Owner, Guid.NewGuid());
        madeUp.Status.Should().Be(HttpStatusCode.NotFound, madeUp.Body);
        ErrorOf(madeUp.Body).Should().Be(NotFoundCode);

        foreach (var (caller, id) in new[]
                 {
                     (OwnerB, FarmPhoto), (OwnerB, OwnerLogPhoto), (OwnerB, Receipt), (Owner, FarmBPhoto), (Paused, OwnerLogPhoto),
                 })
        {
            var body = await AssertRefusedAsync(caller, id, HttpStatusCode.NotFound);
            ErrorOf(body).Should().Be(NotFoundCode, "no hint that the photo exists");
        }

        // Control: the same rows take their own maker's bytes, so the refusals above were not a dead route.
        var own = await UploadAsync(OwnerB, FarmBPhoto);
        own.Status.Should().Be(HttpStatusCode.OK, own.Body);
        (await UploadAuditsAsync(FarmBPhoto)).Should().Equal([(OwnerB, FarmB)]);
        var ours = await UploadAsync(Owner, OwnerLogPhoto);
        ours.Status.Should().Be(HttpStatusCode.OK, ours.Body);
    }

    [Fact]
    public async Task Only_the_person_who_made_a_photos_row_may_send_its_bytes()
    {
        await AssertAppRoleIsNotVacuousAsync();
        await PushAppliedAsync(Owner, "create_attachment", "upload-owner-bill", PhotoRow(OwnerBill, FarmA, FarmA, "Bill"));
        await PushAppliedAsync(Mukadam, "create_attachment", "upload-mukadam-bill", PhotoRow(MukadamBill, FarmA, FarmA, "Bill"));

        foreach (var (caller, id) in new[]
                 {
                     (CoOwner, Receipt),        // the सहमालक whose money the owner switched off, on a receipt
                     (Mukadam, OwnerBill),      // a मुकादम who sees no money, on a bill
                     (Mukadam, FarmPhoto),      // and on a bill hung on the farm the older way
                     (Worker, OwnerLogPhoto),   // a कामगार, on the owner's log photo
                     (CoOwner, OwnerLogPhoto),  // a member who may read the record is still not its photo's maker
                     (Owner, WorkerLogPhoto),   // nor is the owner, on a कामगार's photo
                 })
        {
            await AssertRefusedAsync(caller, id, HttpStatusCode.Forbidden);
        }

        // Control: each of the same rows takes its maker's bytes — the मुकादम's own bill too, though he sees no money.
        foreach (var (maker, id) in new[]
                 {
                     (Owner, Receipt), (Owner, OwnerBill), (Owner, FarmPhoto), (Owner, OwnerLogPhoto), (Worker, WorkerLogPhoto),
                     (Mukadam, MukadamBill),
                 })
        {
            var (status, body) = await UploadAsync(maker, id);
            status.Should().Be(HttpStatusCode.OK, "{0} made {1}: {2}", maker, id, body);
            (await UploadAuditsAsync(id)).Should().Equal([(maker, FarmA)]);
        }
    }

    [Theory]
    [InlineData("audience")]
    [InlineData("plots")]
    public async Task The_person_who_took_a_photo_still_sends_it_after_the_record_leaves_him_and_nobody_elses(string narrowedBy)
    {
        await AssertAppRoleIsNotVacuousAsync();
        await PushAppliedAsync(Mukadam, "create_attachment", "upload-mukadam-photo", PhotoRow(MukadamPhotoOnOwnerLog, FarmA, OwnerLog, "DailyLog"));
        if (narrowedBy == "audience")
        {
            await SetLogAudienceAsync(OwnerLog, "OnlyMe");
        }
        else
        {
            await ExecOnSuperuserAsync("""
                INSERT INTO ssf.plots ("Id", farm_id, name, area_in_acres, created_at_utc, modified_at_utc)
                VALUES (@plot, @farm, 'प्लॉट A2', 1.0, NOW(), NOW());
                """, ("plot", SecondPlot), ("farm", FarmA));
            await SetPlotScopeAsync(Mukadam, "ChosenPlots", SecondPlot);
        }

        await AssertRefusedAsync(Mukadam, OwnerLogPhoto, HttpStatusCode.Forbidden);

        // He took this one before the record left him: its bytes still reach the server (PRV fix pass 3, item 7).
        var his = await UploadAsync(Mukadam, MukadamPhotoOnOwnerLog);
        his.Status.Should().Be(HttpStatusCode.OK, his.Body);
    }

    [Fact]
    public async Task The_maker_is_refused_while_his_seat_on_the_farm_is_not_active()
    {
        await AssertAppRoleIsNotVacuousAsync();

        // PendingOtpClaim, PendingApproval, Suspended, Revoked, Exited.
        foreach (var seatStatus in new[] { 1, 2, 4, 5, 6 })
        {
            await SetSeatStatusAsync(Worker, seatStatus);
            var body = await AssertRefusedAsync(Worker, WorkerLogPhoto, HttpStatusCode.NotFound);
            ErrorOf(body).Should().Be(NotFoundCode, "seat status {0} reads nothing of the farm", seatStatus);
        }

        // Control: the same person and the same photo, with the seat Active again.
        await SetSeatStatusAsync(Worker, 3);
        var again = await UploadAsync(Worker, WorkerLogPhoto);
        again.Status.Should().Be(HttpStatusCode.OK, again.Body);
    }

    [Fact]
    public async Task A_finalized_photo_takes_no_second_file()
    {
        await AssertAppRoleIsNotVacuousAsync();
        var first = await UploadAsync(Worker, WorkerLogPhoto);
        first.Status.Should().Be(HttpStatusCode.OK, first.Body);
        var before = await SnapshotAsync(WorkerLogPhoto);

        var (status, body) = await UploadAsync(Worker, WorkerLogPhoto, [.. Jpeg, 0x77, 0x77]);

        status.Should().Be(HttpStatusCode.BadRequest, body);
        ErrorOf(body).Should().Be(FinalizedCode);
        (await SnapshotAsync(WorkerLogPhoto)).Should().Be(before, "nothing of the row changed");
        (await UploadAuditsAsync(WorkerLogPhoto)).Should().Equal([(Worker, FarmA)]);
        (await DownloadAsync(Worker, WorkerLogPhoto)).Should().Equal(Jpeg, "the first file stands");
    }

    [Fact]
    public async Task Of_two_uploads_of_one_pending_photo_at_once_only_one_is_kept()
    {
        await AssertAppRoleIsNotVacuousAsync();
        byte[] one = [.. Jpeg, 0x11];
        byte[] two = [.. Jpeg, 0x22, 0x22];
        Task<(HttpStatusCode Status, string Body)>[] uploads;
        long waiting;

        // The row is held from outside until BOTH requests are waiting on it, so they really are in flight together.
        await using (var holder = new NpgsqlConnection(SuperuserConn))
        {
            await holder.OpenAsync();
            await using var hold = await holder.BeginTransactionAsync();
            await using (var lockRow = new NpgsqlCommand("""SELECT 1 FROM ssf.attachments WHERE "Id" = @id FOR UPDATE""", holder, hold))
            {
                lockRow.Parameters.AddWithValue("id", OwnerLogPhoto);
                await lockRow.ExecuteNonQueryAsync();
            }

            uploads = [Task.Run(() => UploadAsync(Owner, OwnerLogPhoto, one)), Task.Run(() => UploadAsync(Owner, OwnerLogPhoto, two))];
            waiting = await WaitForLockWaitersAsync(2);
            await hold.RollbackAsync();
        }

        var answers = await Task.WhenAll(uploads);

        var said = string.Join(" | ", answers.Select(a => $"{(int)a.Status} {a.Body}"));
        waiting.Should().Be(2, "both uploads must be waiting on the one row, or nothing is proven: {0}", said);
        answers.Select(a => a.Status).Should().BeEquivalentTo([HttpStatusCode.OK, HttpStatusCode.BadRequest], said);
        ErrorOf(answers.Single(a => a.Status == HttpStatusCode.BadRequest).Body).Should().Be(FinalizedCode);
        var kept = answers[0].Status == HttpStatusCode.OK ? one : two;
        (await RowAsync(OwnerLogPhoto)).Should().Be(("Finalized", (long?)kept.Length));
        (await UploadAuditsAsync(OwnerLogPhoto)).Should().Equal([(Owner, FarmA)]);
        (await DownloadAsync(Owner, OwnerLogPhoto)).Should().Equal(kept, "the refused upload overwrote nothing");
    }

    [Fact]
    public async Task A_file_over_ten_megabytes_is_refused_and_nothing_is_stored()
    {
        await AssertAppRoleIsNotVacuousAsync();
        var tooBig = new byte[(10 * 1024 * 1024) + 1];
        Jpeg.CopyTo(tooBig, 0);
        var before = await SnapshotAsync(OwnerLogPhoto);

        var (status, body) = await UploadAsync(Owner, OwnerLogPhoto, tooBig);

        Output.WriteLine($"[LIMIT] {(int)status} {body}");
        ((int)status).Should().BeOneOf([400, 413], body);
        (await SnapshotAsync(OwnerLogPhoto)).Should().Be(before);
        StoredFiles(OwnerLogPhoto).Should().BeEmpty();
    }

    // ── Doors ────────────────────────────────────────────────────────────────────────────

    /// <summary>The phone's own upload request: one multipart part called <c>file</c>.</summary>
    private async Task<(HttpStatusCode Status, string Body)> UploadAsync(Guid user, Guid attachmentId, byte[]? bytes = null)
    {
        using var form = new MultipartFormDataContent();
        var file = new ByteArrayContent(bytes ?? Jpeg);
        file.Headers.ContentType = new MediaTypeHeaderValue("image/jpeg");
        form.Add(file, "file", "photo.jpg");
        using var request = new HttpRequestMessage(HttpMethod.Post, $"/shramsafal/attachments/{attachmentId}/upload") { Content = form };
        using var response = await SendRequestAsync(request, user);
        return (response.StatusCode, await response.Content.ReadAsStringAsync());
    }

    /// <summary>An upload that must be refused: that status, nothing of the row handed back, nothing changed or stored.</summary>
    private async Task<string> AssertRefusedAsync(Guid caller, Guid attachmentId, HttpStatusCode expected)
    {
        var before = await SnapshotAsync(attachmentId);

        var (status, body) = await UploadAsync(caller, attachmentId);

        status.Should().Be(expected, "{0} may not send bytes into {1}: {2}", caller, attachmentId, body);
        body.Should().NotContain("linkedEntityId", "a refusal hands back nothing of the row");
        (await SnapshotAsync(attachmentId)).Should().Be(before, "nothing of {0} changed", attachmentId);
        (await UploadAuditsAsync(attachmentId)).Should().BeEmpty();
        StoredFiles(attachmentId).Should().BeEmpty("no byte of {0} was stored", attachmentId);
        return body;
    }

    private async Task<byte[]> DownloadAsync(Guid user, Guid attachmentId)
    {
        using var response = await SendAsync(HttpMethod.Get, $"/shramsafal/attachments/{attachmentId}/download", user);
        response.StatusCode.Should().Be(HttpStatusCode.OK);
        return await response.Content.ReadAsByteArrayAsync();
    }

    private static string? ErrorOf(string body) => JsonDocument.Parse(body).RootElement.GetProperty("error").GetString();

    private static Dictionary<string, object?> PhotoRow(Guid id, Guid farm, Guid parent, string parentType) => new()
    {
        ["attachmentId"] = id,
        ["farmId"] = farm,
        ["linkedEntityId"] = parent,
        ["linkedEntityType"] = parentType,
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

    private Task SetSeatStatusAsync(Guid person, int status) => ExecOnSuperuserAsync(
        "UPDATE ssf.farm_memberships SET status = @status, modified_at_utc = NOW() WHERE farm_id = @farm AND user_id = @user",
        ("status", status), ("farm", FarmA), ("user", person));

    // ── Ground truth: the database as superuser, and the file store ─────────────────────

    private IReadOnlyList<string> StoredFiles(Guid attachmentId)
    {
        var root = HostServices.GetRequiredService<IOptions<StorageOptions>>().Value.DataDirectory;
        return Directory.Exists(root)
            ? Directory.GetFiles(root, $"{attachmentId:N}*", SearchOption.AllDirectories)
            : [];
    }

    /// <summary>The whole stored row, so "nothing changed" means every column.</summary>
    private async Task<string> SnapshotAsync(Guid attachmentId)
    {
        await using var db = new NpgsqlConnection(SuperuserConn);
        await db.OpenAsync();
        await using var command = db.CreateCommand();
        command.CommandText = """SELECT row_to_json(a)::text FROM ssf.attachments a WHERE a."Id" = @id""";
        command.Parameters.AddWithValue("id", attachmentId);
        var row = await command.ExecuteScalarAsync();
        row.Should().NotBeNull("attachment {0} exists", attachmentId);
        return (string)row!;
    }

    private async Task<(string Status, long? Size)> RowAsync(Guid attachmentId)
    {
        var row = JsonDocument.Parse(await SnapshotAsync(attachmentId)).RootElement;
        var size = row.GetProperty("size_bytes");
        return (row.GetProperty("status").GetString()!, size.ValueKind == JsonValueKind.Null ? null : size.GetInt64());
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

    private async Task<long> WaitForLockWaitersAsync(int expected)
    {
        await using var db = new NpgsqlConnection(SuperuserConn);
        await db.OpenAsync();
        long waiting = 0;
        for (var attempt = 0; attempt < 200 && waiting < expected; attempt++)
        {
            await Task.Delay(100);
            await using var count = new NpgsqlCommand(
                "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'", db);
            waiting = (long)(await count.ExecuteScalarAsync())!;
        }

        return waiting;
    }
}
