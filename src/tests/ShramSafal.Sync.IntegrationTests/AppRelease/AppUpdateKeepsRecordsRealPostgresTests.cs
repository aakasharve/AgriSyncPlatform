// spec: control-room-app-versions-2026-11-12 (founder, 31 Dec 2026: a new version downloaded from the store loses and doubles nothing)
using System;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Http.Json;
using System.Text.Json;
using System.Threading.Tasks;
using FluentAssertions;
using Npgsql;
using ShramSafal.Sync.IntegrationTests.Memberships;
using Xunit;
using Xunit.Abstractions;

namespace ShramSafal.Sync.IntegrationTests.AppRelease;

/// <summary>
/// One phone, before and after a Play Store update, against the real push route and database. An app update keeps the phone's
/// device id and its waiting records, so the only thing that changes on the wire is the version it reports: "0.9.0" from every
/// release up to 1.0.17, the true version from 1.0.18.
/// </summary>
public sealed class AppUpdateKeepsRecordsRealPostgresTests(ITestOutputHelper output) : RoleScopedFarm(output)
{
    private const string OldApp = "0.9.0";
    private const string NewApp = "1.0.18";
    private const string Phone = "device-app-update";

    [Fact]
    public async Task Records_sent_before_across_and_after_the_update_are_each_stored_once()
    {
        var saidBefore = Entry("update-before");
        var waiting = Entry("update-waiting");
        var saidAfter = Entry("update-after");

        // The old app sends one entry; the server stores it, but the answer never reaches the phone. A second entry is
        // spoken without network and still waits on the phone when the update installs.
        (await PushFromPhoneAsync(OldApp, saidBefore)).Should().Equal("applied");

        // After the update the phone sends everything it still holds, then a new entry.
        (await PushFromPhoneAsync(NewApp, saidBefore, waiting)).Should().Equal("duplicate", "applied");
        (await PushFromPhoneAsync(NewApp, saidAfter)).Should().Equal("applied");

        // A phone that has not updated yet is still accepted afterwards, and a repeat from it is still one entry.
        (await PushFromPhoneAsync(OldApp, saidAfter)).Should().Equal("duplicate");

        Guid[] logs = [saidBefore.LogId, waiting.LogId, saidAfter.LogId];
        (await CountAsync("SELECT COUNT(*) FROM ssf.daily_logs WHERE \"Id\" = ANY(@ids)", ("ids", logs))).Should().Be(3);
        (await CountAsync("SELECT COUNT(*) FROM ssf.sync_mutations WHERE device_id = @device", ("device", Phone))).Should().Be(3);
    }

    private static (string RequestId, Guid LogId) Entry(string requestId) => (requestId, Guid.NewGuid());

    private async Task<IReadOnlyList<string>> PushFromPhoneAsync(string appVersion, params (string RequestId, Guid LogId)[] entries)
    {
        var body = new
        {
            deviceId = Phone,
            mutations = entries.Select(e => new
            {
                clientRequestId = e.RequestId,
                mutationType = "create_daily_log",
                payload = LogPayload(e.LogId, Owner, CrewOf(e.LogId), 2, null, null, [], null),
            }),
        };

        using var response = await SendAsync(HttpMethod.Post, "/sync/push", Owner, body, appVersion);
        response.StatusCode.Should().Be(HttpStatusCode.OK);
        var answer = await response.Content.ReadFromJsonAsync<JsonElement>();
        return ArrayOf(answer, "results").Select(r => r.GetProperty("status").GetString()!).ToList();
    }

    /// <summary>The same entry carries the same crew id when it is sent again, as the phone's stored copy does.</summary>
    private static Guid CrewOf(Guid logId)
    {
        var bytes = logId.ToByteArray();
        bytes[0] ^= 0xFF;
        return new Guid(bytes);
    }

    private async Task<long> CountAsync(string sql, params (string Name, object Value)[] args)
    {
        await using var connection = new NpgsqlConnection(SuperuserConn);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand(sql, connection);
        foreach (var (name, value) in args)
        {
            command.Parameters.AddWithValue(name, value);
        }

        return (long)(await command.ExecuteScalarAsync())!;
    }
}
