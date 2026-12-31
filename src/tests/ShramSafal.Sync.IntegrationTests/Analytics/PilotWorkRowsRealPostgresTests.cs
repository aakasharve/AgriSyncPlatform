// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T4)
using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using ShramSafal.Domain.Logs;
using Xunit;

namespace ShramSafal.Sync.IntegrationTests.Analytics;

/// <summary>
/// The rows the pilot's levels of real work are counted from, read from a real database as <c>agrisync_app</c>, one farm per
/// row-level security scope, and the four times kept apart.
///
/// <para>Seeded (made-up GUIDs, fake names; countedAt = 11 Dec 12:00 India time):</para>
/// <list type="bullet">
/// <item>P (pilot farm), owner O and mukadam M.
/// R1 by O, work date 9 Dec, received 9 Dec 20:00: lines L1, L2; content v1 (phone time 9 Dec 19:00) stands for both, v2
/// (phone time 10 Dec 08:00) only for L2. Self-attested at 20:00; a later check after the counting instant.
/// R2 by M: line L3; v1 stands for it, v2 for nothing (every line superseded).
/// R3 by O: one line, never revised, no content row (an old phone).
/// R4 by O: received after the counting instant.
/// R5 by O: one line, saved on 10 Dec from a sample plot (<c>from_sample_plot = true</c>, T5).</item>
/// <item>Q: another farm with a record and a voice job, not handed to the reader.</item>
/// <item>Voice: J1 on P (failed), J2 on Q. App events on P: a summary of 8 Dec opened on 9 Dec, a typed form opened, a summary
/// with a date key that is not a day; one event on Q.</item>
/// </list>
/// </summary>
[Trait("Category", "RequiresPostgres")]
public sealed class PilotWorkRowsRealPostgresTests(Xunit.Abstractions.ITestOutputHelper output)
    : AdminCountingRealPostgresHarness(output)
{
    private static readonly Guid O = G("7401");
    private static readonly Guid M = G("7402");
    private static readonly Guid Y = G("7403");

    private static readonly Guid P = G("f74a");
    private static readonly Guid Q = G("f74b");

    private static readonly Guid R1 = G("e741");
    private static readonly Guid R2 = G("e742");
    private static readonly Guid R3 = G("e743");
    private static readonly Guid R4 = G("e744");
    private static readonly Guid RQ = G("e745");
    private static readonly Guid R5 = G("e746");

    private static readonly Guid L1 = G("1741");
    private static readonly Guid L2 = G("1742");
    private static readonly Guid L3 = G("1743");
    private static readonly Guid L4 = G("1744");
    private static readonly Guid L5 = G("1746");

    private static readonly Guid J1 = G("a741");
    private static readonly Guid J2 = G("a742");

    private static readonly DateTime CountedAt = Ist(12, 11, 12);
    private static readonly DateTime Since = Ist(12, 1, 0);

    protected override string ScratchPrefix => "ssf_t4_work";

    protected override async Task SeedAsync(NpgsqlConnection db)
    {
        await SeedFarmAsync(db, P, "Fake Pilot Farm", O, Account(P), Ist(12, 1));
        await SeedMembershipAsync(db, P, O, Account(P), "PrimaryOwner");
        await SeedMembershipAsync(db, P, M, Account(P), "Mukadam");
        await SeedFarmAsync(db, Q, "Fake Other Farm", Y, Account(Q), Ist(12, 1));
        await SeedMembershipAsync(db, Q, Y, Account(Q), "PrimaryOwner");

        await SeedRecordAsync(db, R1, P, O, new DateOnly(2026, 12, 9), Ist(12, 9, 20), contentVersion: 2);
        await SeedLineAsync(db, L1, R1, "pruning");
        await SeedLineAsync(db, L2, R1, "spraying");
        await SeedContentAsync(db, R1, P, O, 1, "2026-12-09T13:30:00.000Z", L1, L2);
        await SeedContentAsync(db, R1, P, O, 2, "2026-12-10T02:30:00.000Z", L2);
        await SeedCheckAsync(db, R1, VerificationStatus.Confirmed, DailyLog.SelfAttestationReason, O, Ist(12, 9, 20));
        await SeedCheckAsync(db, R1, VerificationStatus.Verified, null, M, CountedAt.AddMinutes(1));

        await SeedRecordAsync(db, R2, P, M, new DateOnly(2026, 12, 9), Ist(12, 9, 21), contentVersion: 2);
        await SeedLineAsync(db, L3, R2, "weeding");
        await SeedContentAsync(db, R2, P, M, 1, "2026-12-09T15:00:00.000Z", L3);
        await SeedContentAsync(db, R2, P, M, 2, "2026-12-09T16:00:00.000Z");

        await SeedRecordAsync(db, R3, P, O, new DateOnly(2026, 12, 10), Ist(12, 10, 18), contentVersion: 1);
        await SeedLineAsync(db, L4, R3, "irrigation");

        await SeedRecordAsync(db, R4, P, O, new DateOnly(2026, 12, 11), CountedAt.AddMinutes(5), contentVersion: 1);
        await SeedRecordAsync(db, R5, P, O, new DateOnly(2026, 12, 10), Ist(12, 10, 19), contentVersion: 1, fromSamplePlot: true);
        await SeedLineAsync(db, L5, R5, "spraying");
        await SeedRecordAsync(db, RQ, Q, Y, new DateOnly(2026, 12, 9), Ist(12, 9, 20), contentVersion: 1);
        await SeedLineAsync(db, G("1745"), RQ, "pruning");

        await SeedVoiceJobAsync(db, J1, P, O, Ist(12, 9, 7), "Failed");
        await SeedVoiceJobAsync(db, J2, Q, Y, Ist(12, 9, 7), "Succeeded", 900);

        await SeedAppEventAsync(db, P, O, "closure_summary.viewed", Ist(12, 9, 21), "2026-12-08");
        await SeedAppEventAsync(db, P, O, "closure.started", Ist(12, 9, 8), null);
        await SeedAppEventAsync(db, P, O, "closure_summary.viewed", Ist(12, 9, 22), "8 Dec");
        await SeedAppEventAsync(db, P, O, "closure.verified", Ist(12, 9, 22), null);
        await SeedAppEventAsync(db, Q, Y, "closure.started", Ist(12, 9, 8), null);
    }

    [SkippableFact]
    public async Task Live_lines_after_revision()
    {
        await GuardAsync();

        var rows = await ReadAsync([Pilot(P)]);
        Evidence(rows);

        rows.FarmsNotReadable.Should().Be(0);
        rows.Logs.Select(l => l.RecordId).Should().BeEquivalentTo([R1, R2, R3, R5], "only the listed farm, only before the counting instant");

        var r1 = rows.Logs.Single(l => l.RecordId == R1);
        r1.LiveLines.Should().Be(1, "v2 no longer stands for L1");
        r1.WorkDate.Should().Be(new DateOnly(2026, 12, 9), "daily_logs.log_date");
        r1.ServerReceiptUtc.Should().Be(Ist(12, 9, 20), "daily_logs.created_at_utc");
        r1.PhoneTimeUtc.Should().Be(Ist(12, 9, 19), "capturedAtUtc of the FIRST content row, never the revision's");
        r1.OperatorUserId.Should().Be(O);
        r1.Checks.Should().Equal(
            [new PilotCheckRow(VerificationStatus.Confirmed, DailyLog.SelfAttestationReason, O, Ist(12, 9, 20))],
            "verification_events.occurred_at_utc, only before the counting instant");
        r1.FromSamplePlot.Should().BeNull("a record whose phone did not say stays null (T5): not said, never a guessed 'no'");
        rows.Logs.Single(l => l.RecordId == R5).FromSamplePlot.Should().BeTrue("daily_logs.from_sample_plot, read as stored (T5)");

        var r2 = rows.Logs.Single(l => l.RecordId == R2);
        r2.LiveLines.Should().Be(0, "every line was superseded");
        r2.PhoneTimeUtc.Should().Be(Ist(12, 9, 20, 30));

        var r3 = rows.Logs.Single(l => l.RecordId == R3);
        r3.LiveLines.Should().Be(1, "a record never revised keeps its line");
        r3.PhoneTimeUtc.Should().BeNull("no content row");

        rows.Voice.Should().Equal(new PilotVoiceRow(J1, P, O, Ist(12, 9, 7), Failed: true));
        rows.AppEvents.OrderBy(e => e.OccurredAtUtc).Should().Equal(
            new PilotAppEventRow(P, O, "closure.started", Ist(12, 9, 8), null),
            new PilotAppEventRow(P, O, "closure_summary.viewed", Ist(12, 9, 21), new DateOnly(2026, 12, 8)),
            new PilotAppEventRow(P, O, "closure_summary.viewed", Ist(12, 9, 22), null));

        // The levels over those rows: one India day tried, saved and confirmed (9 Dec); two work dates recorded.
        var farms = new[] { Pilot(P) };
        var records = PilotWorkLevels.Records(rows.Logs, farms, new HashSet<Guid>(), [], CountedAt);
        var tries = PilotWorkLevels.Tries(rows.Voice, rows.AppEvents, farms, new HashSet<Guid>(), CountedAt);
        var week = PilotWorkLevels.Week(records, tries, farms, new DateOnly(2026, 12, 7)).Single();
        week.Should().Be(new PilotFarmWeek(P, new DateOnly(2026, 12, 7), 2, 2, 1, 2, 0, 1), "the sample-plot record R5 is practice: in no level");
        records.Single(r => r.RecordId == R5).Practice.Should().BeTrue("T4's practice rule reads the stored marker");
    }

    [SkippableFact]
    public async Task A_farm_that_cannot_be_read_is_counted_not_zero()
    {
        await GuardAsync();

        var rows = await ReadAsync([Pilot(P), new PilotFarm(Q, Y, Guid.Empty, new DateOnly(2026, 12, 8)), new PilotFarm(G("f74c"), Y, Account(Q), new DateOnly(2026, 12, 8))]);
        Evidence(rows);

        rows.FarmsNotReadable.Should().Be(2, "a farm with no owner account, and a farm whose row does not come back");
        rows.Logs.Select(l => l.FarmId).Distinct().Should().Equal(P);
    }

    private async Task<PilotWorkRows> ReadAsync(IReadOnlyList<PilotFarm> farms)
    {
        var provider = BuildProvider(None);
        await using var scope = AdminScope(provider);
        return await scope.ServiceProvider.GetRequiredService<IPilotWorkRowsReader>().ReadAsync(farms, Since, CountedAt);
    }

    private void Evidence(PilotWorkRows rows) =>
        Output.WriteLine(
            "[EVIDENCE] logs=" + string.Join(",", rows.Logs.Select(l => $"{l.RecordId:N}:{l.LiveLines}@{l.PhoneTimeUtc:o}"))
            + $" voice={rows.Voice.Count} events={rows.AppEvents.Count} notReadable={rows.FarmsNotReadable}");

    private static PilotFarm Pilot(Guid farm) => new(farm, O, Account(farm), new DateOnly(2026, 12, 8));

    private static Guid Account(Guid farm) => G("acc" + farm.ToString("N")[^4..]);

    private static Task SeedRecordAsync(
        NpgsqlConnection db, Guid id, Guid farmId, Guid operatorUserId, DateOnly workDate, DateTime createdAtUtc, int contentVersion,
        bool? fromSamplePlot = null)
    {
        var plotId = Guid.NewGuid();
        return ExecAsync(db, """
            INSERT INTO ssf.daily_logs ("Id", farm_id, plot_id, crop_cycle_id, plot_ids, scope,
                                        operator_user_id, log_date, created_at_utc,
                                        source, model_version, prompt_version, content_version, from_sample_plot)
            VALUES (@id, @fid, @plot, @cycle, ARRAY[@plot], 'Plot',
                    @op, @date, @created,
                    'manual', 'unknown', 'unknown', @version, @sample);
            """,
            ("id", id), ("fid", farmId), ("plot", plotId), ("cycle", Guid.NewGuid()),
            ("op", operatorUserId), ("date", workDate), ("created", createdAtUtc), ("version", contentVersion),
            ("sample", fromSamplePlot));
    }

    private static Task SeedLineAsync(NpgsqlConnection db, Guid id, Guid logId, string activity) =>
        ExecAsync(db, """
            INSERT INTO ssf.log_tasks ("Id", daily_log_id, activity_type, occurred_at_utc)
            VALUES (@id, @log, @activity, NOW());
            """,
            ("id", id), ("log", logId), ("activity", activity));

    /// <summary>One content version whose crop activities are the given lines (an item's id IS its line's id).</summary>
    private static Task SeedContentAsync(
        NpgsqlConnection db, Guid logId, Guid farmId, Guid by, int version, string capturedAtUtc, params Guid[] lines)
    {
        var items = string.Join(",", lines.Select(l => $$"""{"id":"{{l:D}}","title":"Fake work"}"""));
        var document = $$"""{"schema":1,"capturedAtUtc":"{{capturedAtUtc}}","cropActivities":[{{items}}]}""";
        return ExecAsync(db, """
            INSERT INTO ssf.daily_log_contents ("Id", daily_log_id, farm_id, content_version, schema_version, document, origin,
                                                base_version, written_by_user_id, written_at_utc)
            VALUES (gen_random_uuid(), @log, @farm, @version, 1, @doc::jsonb, @origin, @base, @by, NOW());
            """,
            ("log", logId), ("farm", farmId), ("version", version), ("doc", document),
            ("origin", version == 1 ? "create" : "revision"), ("base", version == 1 ? null : version - 1), ("by", by));
    }

    private static Task SeedCheckAsync(
        NpgsqlConnection db, Guid logId, VerificationStatus status, string? reason, Guid by, DateTime occurredAtUtc) =>
        ExecAsync(db, """
            INSERT INTO ssf.verification_events ("Id", daily_log_id, status, reason, verified_by_user_id, occurred_at_utc)
            VALUES (@id, @log, @status, @reason, @by, @at);
            """,
            ("id", Guid.NewGuid()), ("log", logId), ("status", status.ToString()), ("reason", reason), ("by", by),
            ("at", occurredAtUtc));

    private static Task SeedAppEventAsync(
        NpgsqlConnection db, Guid farmId, Guid userId, string type, DateTime occurredAtUtc, string? dateKey) =>
        ExecAsync(db, """
            INSERT INTO analytics.events
                (event_id, event_type, occurred_at_utc, actor_user_id, farm_id, actor_role, trigger, schema_version, props)
            VALUES (@id, @type, @at, @actor, @farm, 'operator', 'manual', 'v1', @props::jsonb);
            """,
            ("id", Guid.NewGuid()), ("type", type), ("at", occurredAtUtc), ("actor", userId), ("farm", farmId),
            ("props", dateKey is null ? "{}" : $$"""{"dateKey":"{{dateKey}}","logsCount":1,"source":"reflect_mount"}"""));
}
