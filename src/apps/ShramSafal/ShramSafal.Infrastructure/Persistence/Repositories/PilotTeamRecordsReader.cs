// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T14, read lists)
using Microsoft.EntityFrameworkCore;
using ShramSafal.Application.Ports;
using ShramSafal.Domain.ControlRoom;

namespace ShramSafal.Infrastructure.Persistence.Repositories;

/// <summary>
/// <see cref="IPilotTeamRecordsReader"/>. SELECTs only, over the request's own <see cref="ShramSafalDbContext"/> (the app role), the way
/// each list's store reads it: the six staff lists and <c>ssf.control_room_people</c> are staff tables without row-level security, so
/// no farm scope is opened and the audited cross-farm factory is never used (no <c>admin_cross_tenant</c> row). No farm row is read:
/// research events, actions and profiles carry farm ids only. Each list is three statements: the total, the newest rows up to the cap
/// (entry time, then id, newest first) and the later rows that replace those (id and replaced id only).
/// </summary>
internal sealed class PilotTeamRecordsReader(ShramSafalDbContext db) : IPilotTeamRecordsReader
{
    public async Task<PilotTeamRows<PilotResearchEvent>> ResearchEventsAsync(int cap, CancellationToken ct)
    {
        var set = db.PilotResearchEvents.AsNoTracking();
        var total = await set.CountAsync(ct);
        var newest = await set.OrderByDescending(e => e.EnteredAtUtc).ThenByDescending(e => e.Id).Take(cap).ToListAsync(ct);
        var ids = newest.Select(e => (Guid?)e.Id).ToList();
        var followers = await set
            .Where(e => ids.Contains(e.ReplacesEventId))
            .Select(e => new Follower(e.Id, e.ReplacesEventId!.Value))
            .ToListAsync(ct);
        return new PilotTeamRows<PilotResearchEvent>(newest, total, ByReplaced(followers));
    }

    public async Task<PilotTeamRows<PilotAction>> ActionsAsync(int cap, CancellationToken ct)
    {
        var set = db.PilotActions.AsNoTracking();
        var total = await set.CountAsync(ct);
        var newest = await set.OrderByDescending(a => a.EnteredAtUtc).ThenByDescending(a => a.Id).Take(cap).ToListAsync(ct);
        var ids = newest.Select(a => (Guid?)a.Id).ToList();
        var followers = await set
            .Where(a => ids.Contains(a.ReplacesActionId))
            .Select(a => new Follower(a.Id, a.ReplacesActionId!.Value))
            .ToListAsync(ct);
        return new PilotTeamRows<PilotAction>(newest, total, ByReplaced(followers));
    }

    public async Task<PilotTeamRows<PilotMonthlyCost>> CostsAsync(int cap, CancellationToken ct)
    {
        var set = db.PilotMonthlyCosts.AsNoTracking();
        var total = await set.CountAsync(ct);
        var newest = await set.OrderByDescending(c => c.EnteredAtUtc).ThenByDescending(c => c.Id).Take(cap).ToListAsync(ct);
        var ids = newest.Select(c => (Guid?)c.Id).ToList();
        var followers = await set
            .Where(c => ids.Contains(c.ReplacesCostId))
            .Select(c => new Follower(c.Id, c.ReplacesCostId!.Value))
            .ToListAsync(ct);
        return new PilotTeamRows<PilotMonthlyCost>(newest, total, ByReplaced(followers));
    }

    public async Task<PilotTeamRows<PilotFarmProfile>> ProfilesAsync(int cap, CancellationToken ct)
    {
        var set = db.PilotFarmProfiles.AsNoTracking();
        var total = await set.CountAsync(ct);
        var newest = await set.OrderByDescending(p => p.EnteredAtUtc).ThenByDescending(p => p.Id).Take(cap).ToListAsync(ct);
        var ids = newest.Select(p => (Guid?)p.Id).ToList();
        var followers = await set
            .Where(p => ids.Contains(p.ReplacesProfileId))
            .Select(p => new Follower(p.Id, p.ReplacesProfileId!.Value))
            .ToListAsync(ct);
        return new PilotTeamRows<PilotFarmProfile>(newest, total, ByReplaced(followers));
    }

    public async Task<PilotTeamRows<PilotVoiceCheck>> VoiceChecksAsync(int cap, CancellationToken ct)
    {
        var set = db.PilotVoiceChecks.AsNoTracking();
        var total = await set.CountAsync(ct);
        var newest = await set.OrderByDescending(c => c.EnteredAtUtc).ThenByDescending(c => c.Id).Take(cap).ToListAsync(ct);
        var ids = newest.Select(c => (Guid?)c.Id).ToList();
        var followers = await set
            .Where(c => ids.Contains(c.ReplacesCheckId))
            .Select(c => new Follower(c.Id, c.ReplacesCheckId!.Value))
            .ToListAsync(ct);
        return new PilotTeamRows<PilotVoiceCheck>(newest, total, ByReplaced(followers));
    }

    public async Task<PilotTeamRows<PilotChange>> ChangesAsync(int cap, CancellationToken ct)
    {
        var set = db.PilotChanges.AsNoTracking();
        var total = await set.CountAsync(ct);
        var newest = await set.OrderByDescending(c => c.EnteredAtUtc).ThenByDescending(c => c.Id).Take(cap).ToListAsync(ct);
        var ids = newest.Select(c => (Guid?)c.Id).ToList();
        var followers = await set
            .Where(c => ids.Contains(c.ReplacesChangeId))
            .Select(c => new Follower(c.Id, c.ReplacesChangeId!.Value))
            .ToListAsync(ct);
        return new PilotTeamRows<PilotChange>(newest, total, ByReplaced(followers));
    }

    public async Task<IReadOnlyList<PilotTeamPerson>> PeopleAsync(CancellationToken ct) =>
        await db.ControlRoomPeople
            .AsNoTracking()
            .Where(p => p.IsActive)
            .OrderBy(p => p.AddedAtUtc).ThenBy(p => p.Id)
            .Select(p => new PilotTeamPerson(p.Id, p.DisplayName, p.UserId))
            .ToListAsync(ct);

    public async Task<IReadOnlyDictionary<Guid, string>> NamesByUserAsync(CancellationToken ct)
    {
        var people = await db.ControlRoomPeople
            .AsNoTracking()
            .Where(p => p.UserId != null)
            .OrderByDescending(p => p.IsActive).ThenByDescending(p => p.AddedAtUtc).ThenByDescending(p => p.Id)
            .Select(p => new { UserId = p.UserId!.Value, p.DisplayName })
            .ToListAsync(ct);
        var names = new Dictionary<Guid, string>();
        foreach (var p in people)
        {
            names.TryAdd(p.UserId, p.DisplayName);
        }

        return names;
    }

    /// <summary>Replaced row id to the row that replaces it (each table's unique index allows one correction per row).</summary>
    private static IReadOnlyDictionary<Guid, Guid> ByReplaced(IEnumerable<Follower> followers) =>
        followers.ToDictionary(f => f.Replaces, f => f.Id);

    private sealed record Follower(Guid Id, Guid Replaces);
}
