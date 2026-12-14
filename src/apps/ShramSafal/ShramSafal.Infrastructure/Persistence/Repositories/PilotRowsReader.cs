using AgriSync.BuildingBlocks.Analytics;
using AgriSync.BuildingBlocks.Persistence;
using AgriSync.SharedKernel.Contracts.Ids;
using Microsoft.EntityFrameworkCore;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetCompanyMis;

namespace ShramSafal.Infrastructure.Persistence.Repositories;

/// <summary>
/// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan 2026-12-10, Task T1). Reads the raw rows
/// the pilot cohort is counted from, the <see cref="ConfirmedFarmDaysReader"/> pattern. Counts nothing; catches nothing
/// (a failed read escapes and the route answers 500, never an empty answer).
/// <list type="number">
/// <item>Every pilot code from <c>public.pilot_codes</c> on the analytics connection (the app role holds SELECT on it,
/// migration <c>AddPilotCodes</c>), as <see cref="AdminMisRepository"/> reads <c>public.users</c>. The code's hash is
/// never read.</item>
/// <item>No code redeemed: no farm is read and the cross-farm factory is not opened (no audit row).</item>
/// <item>Otherwise farm keys (id, owner account) ONCE through the audited cross-farm factory; nothing else is read
/// through that context.</item>
/// <item>Each farm's own row (owner, created) and its seats are read as the app login on the SCOPED context, one farm
/// per transaction, inside <see cref="RlsIdentityScope.RunAsFarmAsync{T}"/>, so row-level security decides what is
/// seen. A key whose owner account is empty, or whose farm row does not come back, is counted as not readable.</item>
/// <item>Above the live-count ceiling no farm row is read.</item>
/// </list>
/// </summary>
public sealed class PilotRowsReader : IPilotRowsReader
{
    private readonly ShramSafalDbContext _db;
    private readonly AnalyticsDbContext _analytics;
    private readonly IAdminDbContextFactory<ShramSafalDbContext> _adminDbFactory;
    private readonly int _maxFarmsForLiveCount;

    public PilotRowsReader(
        ShramSafalDbContext db,
        AnalyticsDbContext analytics,
        IAdminDbContextFactory<ShramSafalDbContext> adminDbFactory)
        : this(db, analytics, adminDbFactory, GetCompanyMisHandler.MaxFarmsForLiveCount)
    {
    }

    /// <summary>Tests only: a small live-count ceiling, never configuration.</summary>
    internal PilotRowsReader(
        ShramSafalDbContext db,
        AnalyticsDbContext analytics,
        IAdminDbContextFactory<ShramSafalDbContext> adminDbFactory,
        int maxFarmsForLiveCount)
    {
        _db = db;
        _analytics = analytics;
        _adminDbFactory = adminDbFactory;
        _maxFarmsForLiveCount = maxFarmsForLiveCount;
    }

    public async Task<PilotRows> ReadAsync(Guid adminUserId, CancellationToken ct = default)
    {
        var codes = await ReadCodesAsync(ct);

        if (!codes.Any(c => c.Status == PilotCodeState.Redeemed))
        {
            return new PilotRows(codes, new PilotFarmKeys([], FarmsNotReadable: 0, LiveCountSkipped: false));
        }

        // Farm keys, through the audited cross-farm factory (one audit row naming the admin).
        List<(Guid FarmId, Guid OwnerAccountId)> keys;
        await using (var admin = await _adminDbFactory.CreateAsync(
                         $"{nameof(PilotRowsReader)}.farm-keys", adminUserId, ct))
        {
            keys = (await admin.Farms
                    .AsNoTracking()
                    .Select(f => new { FarmId = (Guid)f.Id, OwnerAccountId = (Guid)f.OwnerAccountId })
                    .ToListAsync(ct))
                .Select(k => (k.FarmId, k.OwnerAccountId))
                .ToList();
        }

        if (keys.Count > _maxFarmsForLiveCount)
        {
            return new PilotRows(codes, new PilotFarmKeys([], FarmsNotReadable: 0, LiveCountSkipped: true));
        }

        var farms = new List<PilotFarmRow>();
        var notReadable = 0;
        foreach (var (farmId, ownerAccountId) in keys)
        {
            if (ownerAccountId == Guid.Empty)
            {
                notReadable++;
                continue;
            }

            var farm = await RlsIdentityScope.RunAsFarmAsync(
                _db, farmId, ownerAccountId, actorUserId: null,
                token => ReadFarmAsync(farmId, ownerAccountId, token),
                ct);

            if (farm is null)
            {
                notReadable++;
                continue;
            }

            farms.Add(farm);
        }

        return new PilotRows(codes, new PilotFarmKeys(farms, notReadable, LiveCountSkipped: false));
    }

    /// <summary>
    /// spec: pilot plan v2 T16. One farm's rows for the farm research page: the codes as <see cref="ReadAsync"/> reads them;
    /// with no code redeemed nothing else is read. Otherwise that farm's key ONLY through the audited cross-farm factory (one audit
    /// row naming the admin and the farm), then its row and seats under its own scope. No farm with that id: no farm row.
    /// </summary>
    public async Task<PilotRows> ReadForFarmAsync(Guid adminUserId, Guid farmId, CancellationToken ct = default)
    {
        var codes = await ReadCodesAsync(ct);

        if (!codes.Any(c => c.Status == PilotCodeState.Redeemed))
        {
            return new PilotRows(codes, new PilotFarmKeys([], FarmsNotReadable: 0, LiveCountSkipped: false));
        }

        var id = new FarmId(farmId);
        Guid? ownerAccountId;
        await using (var admin = await _adminDbFactory.CreateAsync(
                         $"{nameof(PilotRowsReader)}.farm-key:{farmId:D}", adminUserId, ct))
        {
            var key = await admin.Farms
                .AsNoTracking()
                .Where(f => f.Id == id)
                .Select(f => new { OwnerAccountId = (Guid)f.OwnerAccountId })
                .FirstOrDefaultAsync(ct);
            ownerAccountId = key?.OwnerAccountId;
        }

        if (ownerAccountId is null)
        {
            return new PilotRows(codes, new PilotFarmKeys([], FarmsNotReadable: 0, LiveCountSkipped: false));
        }

        if (ownerAccountId == Guid.Empty)
        {
            return new PilotRows(codes, new PilotFarmKeys([], FarmsNotReadable: 1, LiveCountSkipped: false));
        }

        var account = ownerAccountId.Value;
        var farm = await RlsIdentityScope.RunAsFarmAsync(
            _db, farmId, account, actorUserId: null,
            token => ReadFarmAsync(farmId, account, token),
            ct);

        return farm is null
            ? new PilotRows(codes, new PilotFarmKeys([], FarmsNotReadable: 1, LiveCountSkipped: false))
            : new PilotRows(codes, new PilotFarmKeys([farm], FarmsNotReadable: 0, LiveCountSkipped: false));
    }

    /// <summary>Runs inside the farm's own scope. Null when the farm row does not come back.</summary>
    private async Task<PilotFarmRow?> ReadFarmAsync(Guid farmGuid, Guid ownerAccountId, CancellationToken ct)
    {
        var farmId = new FarmId(farmGuid);

        var farm = await _db.Farms
            .AsNoTracking()
            .Where(f => f.Id == farmId)
            .Select(f => new { OwnerUserId = (Guid)f.OwnerUserId, f.CreatedAtUtc })
            .FirstOrDefaultAsync(ct);

        if (farm is null)
        {
            return null;
        }

        var seats = await _db.FarmMemberships
            .AsNoTracking()
            .Where(m => m.FarmId == farmId)
            .Select(m => new
            {
                UserId = (Guid)m.UserId,
                m.Role,
                m.Status,
                m.JoinedVia,
                FromFarmInvitation = m.InvitationId != null,
                FromPersonalInvitation = m.PersonalInvitationId != null,
                m.Label,
                m.PersonalInvitationId,
            })
            .ToListAsync(ct);

        return new PilotFarmRow(
            farmGuid,
            farm.OwnerUserId,
            ownerAccountId,
            DateTime.SpecifyKind(farm.CreatedAtUtc, DateTimeKind.Utc),
            seats.Select(s => new PilotMemberRow(
                s.UserId, s.Role, s.Status, s.JoinedVia, s.FromFarmInvitation, s.FromPersonalInvitation, s.Label,
                s.PersonalInvitationId)).ToList());
    }

    private async Task<List<PilotCodeRow>> ReadCodesAsync(CancellationToken ct)
    {
        var codes = new List<PilotCodeRow>();
        var conn = _analytics.Database.GetDbConnection();
        var wasOpen = conn.State == System.Data.ConnectionState.Open;
        if (!wasOpen)
        {
            await conn.OpenAsync(ct);
        }

        try
        {
            await using var cmd = conn.CreateCommand();
            // public.pilot_codes (User context, migration 20261210040035_AddPilotCodes): status smallint 0 Issued,
            // 1 Redeemed, 2 Revoked. code_hash is never selected.
            cmd.CommandText = """
                SELECT status, batch_label, redeemed_by_user_id, redeemed_at_utc
                FROM public.pilot_codes
                """;
            await using var r = await cmd.ExecuteReaderAsync(ct);
            while (await r.ReadAsync(ct))
            {
                var status = r.GetInt16(0);
                if (!Enum.IsDefined(typeof(PilotCodeState), status))
                {
                    // ck_pilot_codes_status allows 0, 1 and 2 only; anything else is a schema change this reader
                    // does not know, so it refuses rather than guess.
                    throw new InvalidOperationException(
                        $"public.pilot_codes holds a status this reader does not know ({status}); refusing to count pilot farms.");
                }

                codes.Add(new PilotCodeRow(
                    (PilotCodeState)status,
                    r.GetString(1),
                    r.IsDBNull(2) ? null : r.GetGuid(2),
                    r.IsDBNull(3) ? null : DateTime.SpecifyKind(r.GetDateTime(3), DateTimeKind.Utc)));
            }
        }
        finally
        {
            if (!wasOpen)
            {
                await conn.CloseAsync();
            }
        }

        return codes;
    }
}
