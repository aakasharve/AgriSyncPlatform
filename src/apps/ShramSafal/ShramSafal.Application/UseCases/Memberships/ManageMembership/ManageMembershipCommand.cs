using AgriSync.SharedKernel.Contracts.Ids;

namespace ShramSafal.Application.UseCases.Memberships.ManageMembership;

/// <summary>
/// spec: plr-d7-m1-multiuser-2026-10-26 (step 2) — the six decisions the PRIMARY owner takes about
/// one person on one farm (founder D-22). Each is its own route
/// (<c>farms/{farmId}/memberships/{userId}/…</c>) and one handler applies them, so the guards
/// (primary owner only, never self, never the registrant, the last owner stays, one audit row per
/// real change) are written once and cannot drift between six copies.
/// </summary>
public enum MembershipDecision
{
    /// <summary>Let a waiting person in, choosing the role (and permissions / labour grant).</summary>
    Approve,

    /// <summary>"नको" — the waiting request ends, with a reason.</summary>
    Decline,

    /// <summary>"काम थांबवा" — pause an Active person, with a reason.</summary>
    Suspend,

    /// <summary>"पुन्हा सुरू करा" — let a paused person work again.</summary>
    Restore,

    /// <summary>"शेतातून काढा" — end an Active or paused seat, with a reason.</summary>
    Remove,

    /// <summary>Change the role and / or the stored permission choice of a let-in person.</summary>
    SetAccess,

    /// <summary>
    /// lane 2b (MU design §2, §11.1) — set EXACTLY which authorities a let-in person holds, each
    /// permanent or until an instant. The label is untouched (it grants nothing).
    /// </summary>
    SetAuthorities,

    /// <summary>
    /// spec: plr-d10 lane MU-4 (MU design §2 "Scope", §3 G2) — set which plots a let-in person covers: सर्व प्लॉट, the
    /// chosen plots of THIS farm, or स्वतःचं काम. The label and the authorities are untouched.
    /// </summary>
    SetPlotScope,

    /// <summary>
    /// spec: plr-d10 pilot lane PERM (founder 27 Nov "kinds of work he may record") — set which kinds of work a let-in person may RECORD (the WHOLE
    /// set; all six = no limit). The label, the authorities and the plots are untouched; what he may read does not move.
    /// </summary>
    SetWorkKinds,

    /// <summary>
    /// spec: farmer-experiments-fis-2026-11-30 (D-208) - switch प्रयोग on or off for a let-in person (may he START an experiment). The label, the
    /// authorities, the plots and the kinds of work are untouched. Wired by lane S-sync (T1); until then no route sends it.
    /// </summary>
    SetMayStartExperiments,

    /// <summary>
    /// spec: r18-build-plan-2026-12-31 (F6 option B) - the ticks page's ONE save (ठेवा): any of the plots, the whole authority set, the kinds of
    /// work and the seat rights of a let-in person, in one unit of work. A part left out is left exactly as it is (an older phone's single-part
    /// writes keep working, and this one never takes away what it did not name).
    /// </summary>
    SetRights,
}

/// <param name="FarmId">The farm.</param>
/// <param name="TargetUserId">The person the owner decides about (a user id, not a membership id).</param>
/// <param name="CallerUserId">The acting owner — from the validated JWT subject, never the body.</param>
/// <param name="Decision">Which decision.</param>
/// <param name="Role">Approve: required (<c>Worker</c> / <c>Mukadam</c>; a co-owner / family seat
/// waits for step 2b). SetAccess: optional (absent = keep).</param>
/// <param name="Permissions">Permission NAMES to store. Absent (<c>null</c>) = the role's defaults
/// on Approve; on SetAccess absent = keep the stored choice on an unchanged role, and the NEW
/// role's defaults on a role change (a demotion never carries the old role's powers), or the
/// defaults whenever <see cref="ResetPermissions"/>.</param>
/// <param name="ResetPermissions">SetAccess only: go back to the role's defaults (store <c>null</c>).</param>
/// <param name="GrantLabour">Approve only: the हजेरी व पक्कं switch (the existing labour grant, no end
/// date) as DESIRED state — <c>true</c> for the "काम + हजेरी" choice, <c>false</c> = off, even when a
/// grant was left on the waiting request.</param>
/// <param name="LabourGrant">SetAccess only: the हजेरी व पक्कं switch as DESIRED state (no end
/// date). Absent = keep on an unchanged role, OFF on a role change (the new role's default).</param>
/// <param name="Reason">Decline / Suspend / Remove: the owner's words, at most 500 characters.</param>
/// <param name="Authorities">SetAuthorities only (lane 2b): the WHOLE desired set — each a
/// <c>FarmAuthority</c> name and its end as a UTC instant, or <c>null</c> for कायम. Required there,
/// refused on every other decision.</param>
/// <param name="PlotScope">lane MU-4 — SetPlotScope (required) and Approve (optional; absent = every plot): the
/// <c>MembershipPlotScope</c> NAME (<c>AllPlots</c> / <c>ChosenPlots</c> / <c>OwnWork</c>). Refused on every other decision.</param>
/// <param name="PlotIds">lane MU-4 — with <c>ChosenPlots</c> only: one or more plots, each of THIS farm (E4).</param>
/// <param name="WorkKinds">pilot lane PERM — SetWorkKinds only (required there, refused elsewhere): the WHOLE set of kinds he may record, each a
/// <c>WorkKinds</c> name; all six = no limit; empty, unknown or repeated names are refused.</param>
/// <param name="MayStartExperiments">FIS (D-208) - SetMayStartExperiments only (required there, refused elsewhere): प्रयोग on or off for this seat.</param>
public sealed record ManageMembershipCommand(
    FarmId FarmId,
    UserId TargetUserId,
    UserId CallerUserId,
    MembershipDecision Decision,
    string? Role = null,
    IReadOnlyList<string>? Permissions = null,
    bool ResetPermissions = false,
    bool GrantLabour = false,
    bool? LabourGrant = null,
    string? Reason = null,
    string ClientAppVersion = "unknown",
    string AuditDeviceId = "unknown",
    string AuditIpHash = "sha256:unknown",
    IReadOnlyList<ShramSafal.Application.Contracts.Dtos.AuthorityGrantDto>? Authorities = null,
    string? PlotScope = null,
    IReadOnlyList<Guid>? PlotIds = null,
    IReadOnlyList<string>? WorkKinds = null,
    bool? MayStartExperiments = null,
    SeatRightsChoice? SeatRights = null);

/// <summary>
/// spec: r18-build-plan-2026-12-31 (F1, F6) - the seat rights one save sets: शेड्यूल बघणे, प्रयोग बघणे, निरीक्षण नोंदवणे. <c>null</c> = leave that
/// right as it is stored.
/// </summary>
public sealed record SeatRightsChoice(bool? SeeSchedule, bool? SeeExperiments, bool? RecordObservations);
