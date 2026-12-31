using System.Diagnostics;
using System.Text.Json;
using AgriSync.BuildingBlocks.Analytics;
using AgriSync.BuildingBlocks.Auth;
using AgriSync.SharedKernel.Contracts.Ids;
using Microsoft.EntityFrameworkCore;
using ShramSafal.Application.Admin;
using ShramSafal.Application.Admin.Ports;
using ShramSafal.Domain.ControlRoom;
using ShramSafal.Domain.Organizations;
using ShramSafal.Infrastructure.Persistence;

namespace ShramSafal.Infrastructure.Admin;

/// <summary>
/// Resolves the caller's AdminScope. Load-bearing for every admin HTTP request —
/// endpoints never read claims or config for authorization, only this resolver.
///
/// Contract per plan §4.4:
///   0 memberships  → Unauthorized (HTTP 401)
///   1 membership   → Resolved (activeOrgId ignored)
///   &gt;1 memberships, no activeOrgId → Ambiguous (HTTP 428)
///   &gt;1 memberships, activeOrgId in set → Resolved to that org
///   &gt;1 memberships, activeOrgId NOT in set → NotInOrg (HTTP 403)
///
/// Every resolve emits exactly one analytics event for observability —
/// powers mis.admin_scope_health.
///
/// spec: trusted-control-room-2026-11-20 (plan CR-3, Task A3; Lock 2): a Platform seat that is not the Owner (the
/// control room's team seats) holds only what its person's ticks give, and only when the session began at the
/// console's door (<see cref="IControlRoomSession"/>). The matrix rows of Platform Employee, Analyst and the rest no
/// longer decide anything for those seats (K07). The Platform Owner and every other organisation type keep the matrix.
///
/// <para>R17 release review item 7 (spec: r14-test-build-review-repair-plan-2026-12-14): the Platform Owner, too, holds
/// the control room only in a session that began at the door. The door admits his number (ControlRoomDoor, via
/// <see cref="IsPlatformOwnerAsync"/>, which is unchanged), and the control room signs in only there; a farmer-app or
/// password session of the same account used to open every admin page, so one stolen phone session was the whole control
/// room. Without the door he resolves like a team seat without it: no module, <see cref="AdminScope.DoorSessionRequired"/>
/// (the routes answer 401, which sends the console to its sign-in page), and not platform admin.</para>
/// </summary>
internal sealed class EntitlementResolver(
    ShramSafalDbContext db,
    IAnalyticsWriter analytics,
    IControlRoomSession session) : IEntitlementResolver
{
    public async Task<ResolveResult> ResolveAsync(
        UserId userId,
        Guid? activeOrgId,
        CancellationToken ct)
    {
        var sw = Stopwatch.StartNew();

        var memberships = await (
            from m in db.OrganizationMemberships
            join o in db.Organizations on m.OrganizationId equals o.Id
            where m.UserId == userId && m.IsActive && o.IsActive
            select new MembershipSummary(
                o.Id,
                o.Name,
                o.Type,
                m.Role))
            .ToListAsync(ct);

        if (memberships.Count == 0)
        {
            await EmitAsync(AnalyticsEventType.AdminScopeUnauthorized, userId, new
            {
                endpointPath = "resolver"
            }, ct);
            return ResolveResult.Unauthorized();
        }

        MembershipSummary selected;
        if (memberships.Count == 1)
        {
            selected = memberships[0];
        }
        else if (activeOrgId is null)
        {
            await EmitAsync(AnalyticsEventType.AdminScopeAmbiguous, userId, new
            {
                membershipCount = memberships.Count
            }, ct);
            return ResolveResult.Ambiguous(memberships);
        }
        else
        {
            var match = memberships.FirstOrDefault(m => m.OrganizationId == activeOrgId.Value);
            if (match is null)
            {
                await EmitAsync(AnalyticsEventType.AdminScopeForbidden, userId, new
                {
                    requestedOrgId = activeOrgId.Value,
                    endpointPath = "resolver"
                }, ct);
                return ResolveResult.NotInOrg(memberships);
            }
            selected = match;
        }

        var isPlatformSeat = selected.OrganizationType == OrganizationType.Platform;
        var isOwner = selected.OrganizationRole == OrganizationRole.Owner;
        // R17 release review item 7: the founder is platform admin only in a door session, like every Platform seat.
        var isPlatformAdmin = isPlatformSeat && isOwner && session.BeganAtTheDoor;

        IReadOnlyList<ModuleEntitlement> modules;
        var doorSessionRequired = false;
        if (!isPlatformSeat)
        {
            modules = EntitlementMatrix.For(selected.OrganizationType, selected.OrganizationRole);
        }
        else if (!session.BeganAtTheDoor)
        {
            modules = ControlRoomTicks.ModulesFor([]);
            doorSessionRequired = true;
        }
        else if (isOwner)
        {
            modules = EntitlementMatrix.For(selected.OrganizationType, selected.OrganizationRole);
        }
        else
        {
            modules = ControlRoomTicks.ModulesFor(await TicksOfAsync(userId, ct));
        }

        var scope = new AdminScope(
            selected.OrganizationId,
            selected.OrganizationType,
            selected.OrganizationRole,
            modules,
            isPlatformAdmin,
            doorSessionRequired);

        sw.Stop();
        await EmitAsync(AnalyticsEventType.AdminScopeResolved, userId, new
        {
            orgId = selected.OrganizationId,
            orgType = selected.OrganizationType.ToString(),
            orgRole = selected.OrganizationRole.ToString(),
            resolveMs = (int)sw.ElapsedMilliseconds,
            membershipCount = memberships.Count
        }, ct);

        return ResolveResult.Resolved(scope, memberships);
    }

    /// <inheritdoc />
    /// <remarks>
    /// lane F99 fix pass 2 (review N-8): the same seats <see cref="ResolveAsync"/> reads (active seat, active organisation),
    /// asked directly and without an analytics event.
    /// </remarks>
    public async Task<bool> IsPlatformOwnerAsync(UserId userId, CancellationToken ct)
        => await (
            from m in db.OrganizationMemberships
            join o in db.Organizations on m.OrganizationId equals o.Id
            where m.UserId == userId && m.IsActive && o.IsActive
                && o.Type == OrganizationType.Platform && m.Role == OrganizationRole.Owner
            select m.Id)
            .AnyAsync(ct);

    /// <inheritdoc />
    /// <remarks>
    /// spec: plr-d10 lane SCH-A (Task 3): the same seats <see cref="ResolveAsync"/> reads (active seat, active organisation),
    /// asked directly and without an analytics event. The Platform Owner's answer is the matrix's; any other Platform seat's is its
    /// <c>schedules</c> tick plus a door session (plan CR-3 Task A3, K07).
    /// </remarks>
    public Task<bool> MayCheckSchedulesAsync(UserId userId, CancellationToken ct)
        => MayAsync(userId, write: true, ct);

    /// <inheritdoc />
    public Task<bool> MayReadScheduleChecksAsync(UserId userId, CancellationToken ct)
        => MayAsync(userId, write: false, ct);

    /// <summary>
    /// The schedule doors under Lock 2: the Platform Owner by the matrix (as before); any other Platform seat only when its
    /// person holds the <c>schedules</c> tick AND the session began at the door. Write and read both.
    /// </summary>
    private async Task<bool> MayAsync(UserId userId, bool write, CancellationToken ct)
    {
        var roles = await PlatformRolesOfAsync(userId, ct);
        if (roles.Contains(OrganizationRole.Owner)
            && EntitlementMatrix.For(OrganizationType.Platform, OrganizationRole.Owner)
                .Any(e => e.ModuleKey == ModuleKey.ScheduleReview && (write ? e.CanWrite : e.CanRead)))
        {
            return true;
        }

        if (!roles.Any(role => role != OrganizationRole.Owner) || !session.BeganAtTheDoor)
        {
            return false;
        }

        return ControlRoomTicks.ModulesFor(await TicksOfAsync(userId, ct))
            .Any(e => e.ModuleKey == ModuleKey.ScheduleReview && (write ? e.CanWrite : e.CanRead));
    }

    /// <summary>The ticks of the caller's active person row; none when there is no such row.</summary>
    private async Task<IReadOnlyList<string>> TicksOfAsync(UserId userId, CancellationToken ct)
    {
        var uid = userId.Value;
        var person = await db.ControlRoomPeople
            .Where(p => p.UserId == uid && p.IsActive)
            .OrderBy(p => p.AddedAtUtc)
            .FirstOrDefaultAsync(ct);
        return person?.Ticks ?? [];
    }

    private Task<List<OrganizationRole>> PlatformRolesOfAsync(UserId userId, CancellationToken ct)
        => (from m in db.OrganizationMemberships
            join o in db.Organizations on m.OrganizationId equals o.Id
            where m.UserId == userId && m.IsActive && o.IsActive && o.Type == OrganizationType.Platform
            select m.Role)
            .Distinct()
            .ToListAsync(ct);

    /// <inheritdoc />
    /// <remarks>lane RATE-1 fix round 1 (F7): the predicate of <see cref="IsPlatformOwnerAsync"/>, for many people in one query.</remarks>
    public async Task<IReadOnlySet<Guid>> PlatformOwnersAmongAsync(IReadOnlyCollection<UserId> userIds, CancellationToken ct)
    {
        var ids = userIds.Distinct().ToList();
        if (ids.Count == 0)
        {
            return new HashSet<Guid>();
        }

        var owners = await (
            from m in db.OrganizationMemberships
            join o in db.Organizations on m.OrganizationId equals o.Id
            where ids.Contains(m.UserId) && m.IsActive && o.IsActive
                && o.Type == OrganizationType.Platform && m.Role == OrganizationRole.Owner
            select m.UserId)
            .Distinct()
            .ToListAsync(ct);
        return owners.Select(u => u.Value).ToHashSet();
    }

    private Task EmitAsync(string eventType, UserId userId, object props, CancellationToken ct)
        => analytics.EmitAsync(new AnalyticsEvent(
                EventId: Guid.NewGuid(),
                EventType: eventType,
                OccurredAtUtc: DateTime.UtcNow,
                ActorUserId: userId,
                FarmId: null,
                OwnerAccountId: null,
                ActorRole: "admin",
                Trigger: "resolver",
                DeviceOccurredAtUtc: null,
                SchemaVersion: "v1",
                PropsJson: JsonSerializer.Serialize(props)),
            ct);
}
