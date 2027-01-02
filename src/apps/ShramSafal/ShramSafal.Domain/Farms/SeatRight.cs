using AgriSync.SharedKernel.Contracts.Roles;

namespace ShramSafal.Domain.Farms;

// spec: r18-build-plan-2026-12-31 (founder faults F1 and F6 option B, sketch page "R18 Fix Sketches")

/// <summary>
/// Three rights of a seat that are NOT <see cref="FarmAuthority"/> names: शेड्यूल बघणे, प्रयोग बघणे and निरीक्षण नोंदवणे. They travel in their own
/// key on every wire (the roster row's <c>seatRights</c>, the pull's <c>experimentStart.mayRecord</c> and <c>accessScopes.seeSchedule</c>), so the
/// 13-name authority list every installed phone reads never grows, and an older phone's whole-set PUT of authorities cannot take them away.
/// </summary>
public enum SeatRight
{
    /// <summary>शेड्यूल बघणे: the plot's schedule, today's and the coming planned steps. Only ever narrows the farm overview a seat already reads.</summary>
    SeeSchedule,

    /// <summary>प्रयोग बघणे: the farm's experiments.</summary>
    SeeExperiments,

    /// <summary>निरीक्षण नोंदवणे: an observation on a running experiment. Needs <see cref="SeeExperiments"/>.</summary>
    RecordObservations,
}

/// <summary>
/// THE rule of the three seat rights. Stored per seat as a nullable value (<c>null</c> = the role's default, so every seat that was never touched
/// answers what it answered before these rights existed):
/// <list type="bullet">
/// <item>The owner tier (the primary owner and a co-owner / family seat) always holds all three; nothing stored decides for it.</item>
/// <item><see cref="SeatRight.SeeSchedule"/>: on by default for every seat. A कामगार label and a स्वतःचं काम scope never read the farm overview,
/// so they can never be given it (<see cref="CanBeHeldBy"/>).</item>
/// <item><see cref="SeatRight.SeeExperiments"/> and <see cref="SeatRight.RecordObservations"/>: on by default for every seat except a कामगार
/// (off; an existing कामगार whose old प्रयोग switch was on was given both by migration <c>AddSeatRights</c>).</item>
/// <item>Recording an observation needs seeing experiments (<see cref="Needs"/>).</item>
/// </list>
/// Starting an experiment is none of these: the owner tier only, and no seat right grants it.
/// </summary>
public static class SeatRights
{
    public static readonly IReadOnlyList<SeatRight> All = [SeatRight.SeeSchedule, SeatRight.SeeExperiments, SeatRight.RecordObservations];

    /// <summary>The primary owner and a co-owner / family seat: they hold every seat right, and only they may start an experiment.</summary>
    public static bool IsOwnerTier(AppRole role) => role is AppRole.PrimaryOwner or AppRole.SecondaryOwner;

    /// <summary>What a seat of <paramref name="role"/> holds when nothing is stored for it.</summary>
    public static bool DefaultFor(AppRole role, SeatRight right) => right switch
    {
        SeatRight.SeeSchedule => true,
        SeatRight.SeeExperiments or SeatRight.RecordObservations => role != AppRole.Worker,
        _ => false,
    };

    /// <summary>Whether a seat of <paramref name="role"/> on <paramref name="scope"/> could ever hold <paramref name="right"/>.</summary>
    public static bool CanBeHeldBy(AppRole role, SeatRight right, MembershipPlotScope scope) =>
        right != SeatRight.SeeSchedule || IsOwnerTier(role) || (role != AppRole.Worker && scope != MembershipPlotScope.OwnWork);

    /// <summary>The right <paramref name="right"/> cannot be held without, or <c>null</c>.</summary>
    public static SeatRight? Needs(SeatRight right) => right == SeatRight.RecordObservations ? SeatRight.SeeExperiments : null;

    /// <summary>
    /// Does a seat of <paramref name="role"/> on <paramref name="scope"/> hold <paramref name="right"/>, given what is stored (<c>null</c> = the
    /// default)? A dependent right is held only with what it needs.
    /// </summary>
    public static bool Holds(AppRole role, MembershipPlotScope scope, SeatRight right, Func<SeatRight, bool?> stored)
    {
        ArgumentNullException.ThrowIfNull(stored);
        if (IsOwnerTier(role))
        {
            return true;
        }

        if (!CanBeHeldBy(role, right, scope))
        {
            return false;
        }

        if (Needs(right) is { } need && !Holds(role, scope, need, stored))
        {
            return false;
        }

        return stored(right) ?? DefaultFor(role, right);
    }
}
