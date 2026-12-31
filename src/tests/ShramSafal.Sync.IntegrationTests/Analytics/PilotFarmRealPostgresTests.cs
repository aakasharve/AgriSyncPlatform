// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T16 and its 14 Dec decision)
using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using AgriSync.BuildingBlocks.Abstractions;
using FluentAssertions;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Npgsql;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using ShramSafal.Domain.ControlRoom;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Logs;
using Xunit;

namespace ShramSafal.Sync.IntegrationTests.Analytics;

/// <summary>
/// One pilot farm's page read from a real database as <c>agrisync_app</c> (E3 first). The redeemed codes on the analytics
/// connection; the farm's owner account through ONE audited cross-farm open naming the farm; the farm's seats, records and marks
/// inside that farm's own row-level security scope; the research events from the team's ledger. Two pilot farms are seeded so the
/// page of one is shown never to carry a person, a record or an event of the other.
///
/// <para>Seeded (made-up GUIDs, fake names; counted Thursday 17 Dec 12:00 India time):</para>
/// <list type="bullet">
/// <item>A: owner OA (pilot code, 1 Dec); family member FA (personal invitation, labelled family); mukadam MA (farm invitation,
/// QR); worker WA (farm invitation, QR) who never records. Records: OA's on 15 Dec (self-attested); FA's on 16 Dec, confirmed by
/// OA; MA's on 16 Dec, disputed by OA. A research event says OA could not find the voice diary for FA's record. Personal
/// invitations: FA's own (accepted, named by her seat), one open (made 15 Dec), one withdrawn, one past its seven days.</item>
/// <item>B: owner OB (pilot code, 1 Dec); worker WB (QR). Records: OB's on 15 Dec; WB's on 16 Dec, two of them. Personal
/// invitations: two open (made 14 and 16 Dec).</item>
/// </list>
/// <para>The invitations are read as the app role under each farm's own scope (FORCE row-level security on
/// <c>ssf.farm_personal_invitations</c>): farm A's never reach farm B's count, and the reverse.</para>
/// </summary>
[Trait("Category", "RequiresPostgres")]
public sealed class PilotFarmRealPostgresTests(Xunit.Abstractions.ITestOutputHelper output)
    : AdminCountingRealPostgresHarness(output)
{
    private const string PilotBatch = "pilot-2026-12-08";

    private static readonly Guid Admin = G("ad16");
    private static readonly Guid TestAccount = G("1699");
    private static readonly DateTime Now = Ist(12, 17, 12);

    private static readonly Guid A = G("f16a");
    private static readonly Guid OA = G("1601");
    private static readonly Guid FA = G("1602");
    private static readonly Guid MA = G("1603");
    private static readonly Guid WA = G("1604");
    private static readonly Guid FaRecord = G("e162");
    private static readonly Guid FaInvitation = G("e1a1");

    private static readonly Guid B = G("f16b");
    private static readonly Guid OB = G("1611");
    private static readonly Guid WB = G("1612");

    protected override string ScratchPrefix => "ssf_t16_farm";

    protected override async Task SeedAsync(NpgsqlConnection db)
    {
        await SeedFarmAsync(db, A, "Example Farm A", OA, Account(A), Ist(12, 1, 8));
        await SeedSeatAsync(db, A, OA, "PrimaryOwner", JoinedVia.PrimaryOwnerBootstrap);
        await SeedSeatAsync(db, A, FA, "Worker", JoinedVia.PersonalInvitation, personalInvitation: FaInvitation, label: "Family");
        await SeedSeatAsync(db, A, MA, "Mukadam", JoinedVia.QrScan, farmInvitation: true);
        await SeedSeatAsync(db, A, WA, "Worker", JoinedVia.QrScan, farmInvitation: true);
        await SeedCodeAsync(db, OA, Ist(12, 1, 10));

        await SeedRecordAsync(db, G("e161"), A, OA, Ist(12, 15, 18));
        await SeedCheckAsync(db, G("e161"), VerificationStatus.Confirmed, DailyLog.SelfAttestationReason, OA, Ist(12, 15, 18));
        await SeedRecordAsync(db, FaRecord, A, FA, Ist(12, 16, 9));
        await SeedCheckAsync(db, FaRecord, VerificationStatus.Confirmed, null, OA, Ist(12, 16, 20));
        await SeedRecordAsync(db, G("e163"), A, MA, Ist(12, 16, 10));
        await SeedCheckAsync(db, G("e163"), VerificationStatus.Disputed, null, OA, Ist(12, 16, 20));

        await SeedFarmAsync(db, B, "Example Farm B", OB, Account(B), Ist(12, 1, 8));
        await SeedSeatAsync(db, B, OB, "PrimaryOwner", JoinedVia.PrimaryOwnerBootstrap);
        await SeedSeatAsync(db, B, WB, "Worker", JoinedVia.QrScan, farmInvitation: true);
        await SeedCodeAsync(db, OB, Ist(12, 1, 11));

        await SeedRecordAsync(db, G("e164"), B, OB, Ist(12, 15, 18));
        await SeedRecordAsync(db, G("e165"), B, WB, Ist(12, 16, 9));
        await SeedRecordAsync(db, G("e166"), B, WB, Ist(12, 16, 11));

        await SeedInvitationAsync(db, FaInvitation, A, OA, "Accepted", Ist(12, 2, 10), claimedBy: FA);
        await SeedInvitationAsync(db, G("e1a2"), A, OA, "Waiting", Ist(12, 15, 10));
        await SeedInvitationAsync(db, G("e1a3"), A, OA, "Withdrawn", Ist(12, 14, 10));
        await SeedInvitationAsync(db, G("e1a4"), A, OA, "Waiting", Ist(12, 5, 10));
        await SeedInvitationAsync(db, G("e1b1"), B, OB, "Waiting", Ist(12, 14, 10));
        await SeedInvitationAsync(db, G("e1b2"), B, OB, "Waiting", Ist(12, 16, 10));
    }

    [SkippableFact]
    public async Task One_farms_people_never_carry_another_farms_rows()
    {
        await GuardAsync();
        await AddCouldNotEventAsync();

        var a = await PageAsync(A);
        var b = await PageAsync(B);
        Evidence("A", a);
        Evidence("B", b);

        a.Status.Should().Be(PilotFarmPage.Pilot);
        a.StartDay.Should().Be(new DateOnly(2026, 12, 1));
        Lines(a).Should().Equal(
            PilotLine.Counted(PilotCollaboration.Members, 4),
            PilotLine.Counted(PilotCollaboration.TakingPart, 3, 4),
            PilotLine.Counted(PilotCollaboration.Invited, 4),
            PilotLine.Counted(PilotCollaboration.InvitedTookPart, 2, 4),
            PilotLine.Counted(PilotCollaboration.InvitedNotJoined, 1),
            PilotLine.Counted(PilotCollaboration.Records, 3),
            PilotLine.Counted(PilotCollaboration.ByAnotherPerson, 2, 3),
            PilotLine.Counted(PilotCollaboration.ApprovedByOwner, 1, 2),
            PilotLine.Counted(PilotCollaboration.Waiting, 0, 3),
            PilotLine.Counted(PilotCollaboration.Disputed, 1, 3),
            PilotLine.Counted(PilotCollaboration.BecauseOwnerCouldNot, 1, 2));

        b.Status.Should().Be(PilotFarmPage.Pilot);
        Lines(b).Should().Equal(
            PilotLine.Counted(PilotCollaboration.Members, 2),
            PilotLine.Counted(PilotCollaboration.TakingPart, 2, 2),
            PilotLine.Counted(PilotCollaboration.Invited, 3),
            PilotLine.Counted(PilotCollaboration.InvitedTookPart, 1, 3),
            PilotLine.Counted(PilotCollaboration.InvitedNotJoined, 2),
            PilotLine.Counted(PilotCollaboration.Records, 3),
            PilotLine.Counted(PilotCollaboration.ByAnotherPerson, 2, 3),
            PilotLine.Counted(PilotCollaboration.ApprovedByOwner, 0, 2),
            PilotLine.Counted(PilotCollaboration.Waiting, 3, 3),
            PilotLine.Counted(PilotCollaboration.Disputed, 0, 3),
            PilotLine.Counted(PilotCollaboration.BecauseOwnerCouldNot, 0, 2));

        // T11: the farm's days and research events are its own too (pilot day 17; records placed by the day the work was done).
        var dec15 = new DateOnly(2026, 12, 15);
        var dec16 = new DateOnly(2026, 12, 16);
        a.PilotDay.Should().Be(17);
        a.Days!.Lines.Single(l => l.Key == PilotFarmDays.Seems).Should().Be(PilotLine.Counted(PilotFarmDays.Seems, 2, 17));
        a.Days.Strip.Where(c => c.Kind != PilotFarmDays.NoEntry).Select(c => (c.Day, c.Kind))
            .Should().Equal((dec15, PilotFarmDays.Seems), (dec16, PilotFarmDays.Seems));
        b.Days!.Lines.Single(l => l.Key == PilotFarmDays.Seems).Should().Be(PilotLine.Counted(PilotFarmDays.Seems, 0, 17));
        b.Days.Lines.Single(l => l.Key == PilotFarmDays.SavedNotConfirmed)
            .Should().Be(PilotLine.Counted(PilotFarmDays.SavedNotConfirmed, 2, 17), "farm B's records were never confirmed");
        b.Days.Strip.Where(c => c.Kind != PilotFarmDays.NoEntry).Select(c => (c.Day, c.Kind))
            .Should().Equal((dec15, PilotFarmDays.SavedNotConfirmed), (dec16, PilotFarmDays.SavedNotConfirmed));
        a.Events!.Items.Should().ContainSingle().Which.Event.RecordId.Should().Be(FaRecord);
        b.Events!.NotMeasuredReason.Should().BeNull();
        b.Events.Items.Should().BeEmpty("farm A's research event never shows on farm B's page");

        (await CrossFarmAuditRowsAsync(Admin)).Should().Be(2, "one audited open per page read, and only for the farm's key");
        (await ScalarAsSuperuserAsync(
            "SELECT count(*) FROM ssf.audit_events WHERE entity_type = 'admin_cross_tenant' AND actor_user_id = @actor AND payload LIKE @farm",
            ("actor", Admin), ("farm", $"%farm-key:{A:D}%"))).Should().Be(1, "the audit row names the farm that was opened");
    }

    [SkippableFact]
    public async Task One_farms_invitations_never_reach_another_farms_count()
    {
        await GuardAsync();

        // The reader itself, as the app role: each farm's rows come back under that farm's own scope only.
        var provider = BuildProvider(new[] { TestAccount });
        await using (var scope = AdminScope(provider))
        {
            var reader = scope.ServiceProvider.GetRequiredService<IPilotInvitationsReader>();
            var farmA = new PilotFarm(A, OA, Account(A), new DateOnly(2026, 12, 1));
            var farmB = new PilotFarm(B, OB, Account(B), new DateOnly(2026, 12, 1));

            var onlyA = await reader.ReadAsync([farmA], Now);
            onlyA.FarmsNotReadable.Should().Be(0);
            onlyA.Invitations.Select(i => i.InvitationId)
                .Should().BeEquivalentTo([FaInvitation, G("e1a2"), G("e1a3"), G("e1a4")], "farm A's four, never farm B's");
            onlyA.Invitations.Should().OnlyContain(i => i.FarmId == A);
            onlyA.Invitations.Single(i => i.InvitationId == FaInvitation).Claimed.Should().BeTrue();

            var onlyB = await reader.ReadAsync([farmB], Now);
            onlyB.Invitations.Select(i => i.InvitationId).Should().BeEquivalentTo([G("e1b1"), G("e1b2")], "farm B's two, never farm A's");

            // A farm read with another farm's owner account: its own scope still shows only its own rows.
            var mixed = await reader.ReadAsync([farmA with { OwnerAccountId = Account(B) }], Now);
            mixed.Invitations.Should().OnlyContain(i => i.FarmId == A);
        }

        // The app role, scoped to farm B, sees none of farm A's invitations (the table's own FORCE policy, not the reader's filter).
        (await CountInvitationsAsAppRoleAsync(scopeFarm: B, rowsOf: A)).Should().Be(0);
        (await CountInvitationsAsAppRoleAsync(scopeFarm: B, rowsOf: B)).Should().Be(2);
        (await CountInvitationsAsAppRoleAsync(scopeFarm: null, rowsOf: A)).Should().Be(0, "with no farm scope set, no row");

        var a = await PageAsync(A);
        var b = await PageAsync(B);
        Lines(a).Single(l => l.Key == PilotCollaboration.InvitedNotJoined).Should().Be(PilotLine.Counted("invitedNotJoined", 1),
            "only the open one: FA's is claimed, one was withdrawn, one ran past its seven days");
        Lines(b).Single(l => l.Key == PilotCollaboration.InvitedNotJoined).Should().Be(PilotLine.Counted("invitedNotJoined", 2));
    }

    [SkippableFact]
    public async Task A_farm_that_is_not_a_pilot_farm_reads_no_farm_row()
    {
        await GuardAsync();

        var page = await PageAsync(G("f16c"));

        page.Status.Should().Be(PilotFarmPage.NotPilot);
        page.People.Should().BeNull();
        (await CrossFarmAuditRowsAsync(Admin)).Should().Be(1, "the farm key is looked up once; there is no farm to read");
    }

    [SkippableTheory]
    [InlineData("public.pilot_codes")]
    [InlineData("ssf.verification_events")]
    [InlineData("ssf.farm_personal_invitations")]
    public async Task A_read_the_database_refuses_gives_reasons_never_a_zero_or_a_failed_page(string table)
    {
        await GuardAsync();
        await ExecAsSuperuserAsync($"REVOKE SELECT ON {table} FROM {IntegrationPostgres.AppRoleUser};");

        var page = await PageAsync(A);
        Evidence($"A without SELECT on {table}", page);

        switch (table)
        {
            case "public.pilot_codes":
                page.Status.Should().Be(PilotFarmPage.NotMeasured);
                page.NotMeasuredReason.Should().Be(PilotOverview.PilotRowsNotReadable);
                page.People.Should().BeNull("an unread list of codes is never 'not a pilot farm'");
                break;
            case "ssf.verification_events":
                page.Status.Should().Be(PilotFarmPage.Pilot);
                Lines(page).Single(l => l.Key == PilotCollaboration.Members).Should().Be(PilotLine.Counted("members", 4));
                Lines(page).Single(l => l.Key == PilotCollaboration.Records)
                    .Should().Be(PilotLine.NotMeasured("records", PilotOverview.WorkRowsNotReadable));
                break;
            case "ssf.farm_personal_invitations":
                page.Status.Should().Be(PilotFarmPage.Pilot);
                Lines(page).Single(l => l.Key == PilotCollaboration.Members).Should().Be(PilotLine.Counted("members", 4));
                Lines(page).Single(l => l.Key == PilotCollaboration.InvitedNotJoined)
                    .Should().Be(PilotLine.NotMeasured("invitedNotJoined", PilotOverview.InvitationsNotReadable), "never a 0");
                Lines(page).Single(l => l.Key == PilotCollaboration.Invited)
                    .Should().Be(PilotLine.NotMeasured("invited", PilotOverview.InvitationsNotReadable));
                Lines(page).Single(l => l.Key == PilotCollaboration.Records).Should().Be(PilotLine.Counted("records", 3));
                break;
        }
    }

    private async Task<PilotFarmDto> PageAsync(Guid farmId)
    {
        var provider = BuildProvider(new[] { TestAccount });
        await using var scope = AdminScope(provider);
        var sp = scope.ServiceProvider;
        var handler = new GetPilotFarmHandler(
            sp.GetRequiredService<IPilotRowsReader>(),
            sp.GetRequiredService<PilotExclusions>(),
            sp.GetRequiredService<IPilotEventStoreReader>(),
            sp.GetRequiredService<IPilotWorkRowsReader>(),
            sp.GetRequiredService<IPilotInvitationsReader>(),
            sp.GetRequiredService<IPilotAlertRowsReader>(),
            sp.GetRequiredService<IPilotRefusedUploadsReader>(),
            sp.GetRequiredService<IPilotResearchEventStore>(),
            sp.GetRequiredService<IPilotActionStore>(),
            sp.GetRequiredService<IControlRoomStore>(),
            NoControlRoomAccounts.Instance,
            sp.GetRequiredService<IPilotFarmProfileStore>(),
            new FixedClock(Now),
            sp.GetRequiredService<ILogger<GetPilotFarmHandler>>());

        var result = await handler.HandleAsync(new GetPilotFarmQuery(Admin, IsPlatformSeat: true, farmId));

        result.IsSuccess.Should().BeTrue(result.IsSuccess ? string.Empty : result.Error.Description);
        return result.Value!;
    }

    /// <summary>Through the team's own store, as the research-event route writes it (the app role; the ledger has no farm scope).</summary>
    private async Task AddCouldNotEventAsync()
    {
        var provider = BuildProvider(new[] { TestAccount });
        await using var scope = AdminScope(provider);
        var store = scope.ServiceProvider.GetRequiredService<IPilotResearchEventStore>();
        var draft = new PilotResearchEventDraft(A, new DateOnly(2026, 12, 16), PilotEventKind.Call, null, PilotAppPart.VoiceDiary,
            null, PilotEventReason.CouldNotFind, PilotOutcome.ObservationOnly, PilotHelped.NotSeen, "Example: made-up call.", null)
        {
            RecordId = FaRecord,
        };
        (await store.TryAddAsync(PilotResearchEvent.Record(Guid.NewGuid(), draft, Ist(12, 16, 21), G("5a16"), null), default))
            .Should().BeTrue();
    }

    private static IReadOnlyList<PilotLine> Lines(PilotFarmDto page) => page.People!.Lines;

    private void Evidence(string label, PilotFarmDto page) =>
        Output.WriteLine($"[EVIDENCE] {label}: status={page.Status} reason={page.NotMeasuredReason ?? "null"} "
            + string.Join(" ", page.People?.Lines.Select(l => $"{l.Key}={l.Value?.ToString() ?? l.NotMeasuredReason}/{l.Of?.ToString() ?? "-"}")
                ?? []));

    private static Guid Account(Guid farm) => G("acc" + farm.ToString("N")[^4..]);

    private static Task SeedCodeAsync(NpgsqlConnection db, Guid user, DateTime redeemedAtUtc) =>
        ExecAsync(db, """
            INSERT INTO public.pilot_codes (id, code_hash, batch_label, created_at_utc, status, redeemed_by_user_id, redeemed_at_utc)
            VALUES (@id, @hash, @batch, @created, 1, @user, @redeemed);
            """,
            ("id", Guid.NewGuid()), ("hash", Guid.NewGuid().ToString("N") + Guid.NewGuid().ToString("N")), ("batch", PilotBatch),
            ("created", Ist(11, 30, 8)), ("user", user), ("redeemed", redeemedAtUtc));

    /// <summary>An active seat with how it was claimed (made-up invitation ids; the columns carry no foreign key).</summary>
    private static Task SeedSeatAsync(
        NpgsqlConnection db, Guid farmId, Guid userId, string role, JoinedVia joined, bool farmInvitation = false,
        Guid? personalInvitation = null, string? label = null) =>
        ExecAsync(db, """
            INSERT INTO ssf.farm_memberships
                ("Id", farm_id, user_id, role, granted_at_utc, modified_at_utc, owner_account_id, status, joined_via,
                 invitation_id, personal_invitation_id, relationship_label)
            VALUES (@id, @farm, @user, @role, NOW(), NOW(), @account, 3, @joined, @invitation, @personal, @label);
            """,
            ("id", Guid.NewGuid()), ("farm", farmId), ("user", userId), ("role", role), ("account", Account(farmId)),
            ("joined", (int)joined), ("invitation", farmInvitation ? Guid.NewGuid() : null),
            ("personal", personalInvitation), ("label", label));

    /// <summary>
    /// One personal invitation (made-up name and phone; seven days to answer), as the superuser seeds it. A claimed one names who
    /// claimed it.
    /// </summary>
    private static Task SeedInvitationAsync(
        NpgsqlConnection db, Guid id, Guid farmId, Guid owner, string status, DateTime createdAtUtc, Guid? claimedBy = null) =>
        ExecAsync(db, """
            INSERT INTO ssf.farm_personal_invitations
                (id, farm_id, farm_name, invited_by_user_id, label, person_name, invited_phone_e164, plot_scope, authorities, code,
                 created_at_utc, expires_at_utc, status, claimed_by_user_id, claimed_at_utc, waits_for_owner, worker_linked,
                 scope_plot_ids, scope_plot_names)
            VALUES (@id, @farm, 'Example Farm', @owner, 'Worker', 'Example Person', @phone, 'OwnWork', '[]'::jsonb, @code,
                    @created, @expires, @status, @claimedBy, @claimedAt, false, false, '{}', '{}');
            """,
            ("id", id), ("farm", farmId), ("owner", owner),
            ("phone", "+9190000" + id.ToString("N")[^5..].Replace('a', '1').Replace('b', '2').Replace('c', '3').Replace('d', '4')
                .Replace('e', '5').Replace('f', '6')),
            ("code", id.ToString("N")[^8..].Replace('a', '1').Replace('b', '2').Replace('c', '3').Replace('d', '4').Replace('e', '5')
                .Replace('f', '6')),
            ("created", createdAtUtc), ("expires", createdAtUtc.Add(PersonalInvitation.Lifetime)), ("status", status),
            ("claimedBy", claimedBy), ("claimedAt", claimedBy is null ? (DateTime?)null : createdAtUtc.AddHours(2)));

    /// <summary>How many of <paramref name="rowsOf"/>'s invitations the app role sees with only <paramref name="scopeFarm"/> set.</summary>
    private async Task<long> CountInvitationsAsAppRoleAsync(Guid? scopeFarm, Guid rowsOf)
    {
        await using var conn = new NpgsqlConnection(AppConn);
        await conn.OpenAsync();
        await using var tx = await conn.BeginTransactionAsync();
        if (scopeFarm is not null)
        {
            await using var set = new NpgsqlCommand("SELECT set_config('agrisync.farm_id', @farm, true);", conn, tx);
            set.Parameters.AddWithValue("farm", scopeFarm.Value.ToString("D"));
            await set.ExecuteNonQueryAsync();
        }

        await using var count = new NpgsqlCommand("SELECT count(*) FROM ssf.farm_personal_invitations WHERE farm_id = @rows;", conn, tx);
        count.Parameters.AddWithValue("rows", rowsOf);
        return (long)(await count.ExecuteScalarAsync())!;
    }

    /// <summary>One record with one line, never revised and with no content row: its day is the day it was received.</summary>
    private static async Task SeedRecordAsync(NpgsqlConnection db, Guid id, Guid farmId, Guid operatorUserId, DateTime createdAtUtc)
    {
        var plotId = Guid.NewGuid();
        await ExecAsync(db, """
            INSERT INTO ssf.daily_logs ("Id", farm_id, plot_id, crop_cycle_id, plot_ids, scope,
                                        operator_user_id, log_date, created_at_utc,
                                        source, model_version, prompt_version, content_version)
            VALUES (@id, @fid, @plot, @cycle, ARRAY[@plot], 'Plot',
                    @op, @date, @created,
                    'manual', 'unknown', 'unknown', 1);
            """,
            ("id", id), ("fid", farmId), ("plot", plotId), ("cycle", Guid.NewGuid()),
            ("op", operatorUserId), ("date", DateOnly.FromDateTime(createdAtUtc + IstOffset)), ("created", createdAtUtc));
        await ExecAsync(db, """
            INSERT INTO ssf.log_tasks ("Id", daily_log_id, activity_type, occurred_at_utc)
            VALUES (@id, @log, 'pruning', NOW());
            """,
            ("id", Guid.NewGuid()), ("log", id));
    }

    private static Task SeedCheckAsync(
        NpgsqlConnection db, Guid logId, VerificationStatus status, string? reason, Guid by, DateTime occurredAtUtc) =>
        ExecAsync(db, """
            INSERT INTO ssf.verification_events ("Id", daily_log_id, status, reason, verified_by_user_id, occurred_at_utc)
            VALUES (@id, @log, @status, @reason, @by, @at);
            """,
            ("id", Guid.NewGuid()), ("log", logId), ("status", status.ToString()), ("reason", reason), ("by", by),
            ("at", occurredAtUtc));

    private sealed class FixedClock(DateTime now) : IClock
    {
        public DateTime UtcNow => now;
    }
}
