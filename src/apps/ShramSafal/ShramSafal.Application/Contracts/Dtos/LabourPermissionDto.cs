namespace ShramSafal.Application.Contracts.Dtos;

/// <summary>
/// LABOUR_PHASE2 Phase 5 — one member's labour-record authority on one farm, as
/// the farm access-management surface needs to RENDER it (founder decision O-4).
///
/// <para><b>Why <see cref="Source"/> exists and why the UI must honour it.</b>
/// An owner-tier member is allowed <i>by role</i> (D5, 2026-09-02: owner-tier
/// ONLY — a Mukadam no longer is); their stored grant flag is <c>false</c> and
/// switching it has no effect. A toggle rendered as interactive for those
/// members would be a control that looks functional and does nothing (doctrine
/// P5) — the same defect the existing <c>TeamMemberCard</c> toggles have today
/// by being local state that reaches no server. So the read tells the client
/// WHICH reason applies, and <see cref="IsGrantEditable"/> says plainly whether
/// the switch may be interactive at all. The write endpoint independently
/// REFUSES a request that would toggle a role-carried capability, so a client
/// that ignores this cannot fake it either.</para>
/// </summary>
/// <param name="UserId">The member.</param>
/// <param name="Role">
/// The member's <c>AppRole</c> on this farm, as its enum NAME
/// ("PrimaryOwner"/"Mukadam"/"Worker"/...), never its ordinal — an ordinal
/// silently re-maps the day a member is inserted into the enum.
/// </param>
/// <param name="Status">
/// The membership status name ("Active"/"Suspended"/"PendingApproval"/...).
/// Non-terminal rows only are returned; the status is exposed so an owner can
/// see they are granting to someone not yet active.
/// </param>
/// <param name="CanManageLabourRecords">
/// The EFFECTIVE answer: may this member correct labour, manage field-operator
/// identity, change attribution, approve/verify, and correct duration. This is
/// the field a client should render as "can do it", never
/// <see cref="HasExplicitGrant"/>.
/// </param>
/// <param name="HasExplicitGrant">
/// The stored <c>can_manage_labour_records</c> column — the owner's explicit
/// decision. Always <c>false</c> for roles that carry the capability anyway.
/// </param>
/// <param name="Source">
/// Why: <c>"OwnerTier"</c> · <c>"ExplicitGrant"</c> · <c>"NotGranted"</c>.
/// (<c>"MukadamDefault"</c> was deleted 2026-09-02 — D5 removed the role carry.)
/// </param>
/// <param name="IsGrantEditable">
/// <c>false</c> for owner-tier — the switch renders permanently on and
/// non-interactive. <c>true</c> for every other role, a Mukadam included.
/// </param>
/// <param name="LabourGrantExpiresAtUtc">
/// The instant the responsibility ends, <c>null</c> for कायम — and <c>null</c>
/// once lapsed: an expired grant reports as NotGranted with no ghost date.
/// </param>
/// <param name="DisplayName">
/// The member's name from the user directory, so the owner's Team page can list
/// and label a member the sync pull never sent (its operator role comes from a
/// table whose RLS hides every other member). Present ONLY on the owner-tier
/// roster read - this route is owner/co-owner-only - and <c>null</c> on the
/// grant-write response and whenever the directory has no name; the client must
/// then show NO name rather than invent one. Additive: older clients ignore it.
/// </param>
/// <param name="Permissions">
/// spec: plr-d7-m1-multiuser-2026-10-26 (step 2) — ADDITIVE: the member's EFFECTIVE permission
/// names (<c>FarmPermission</c>: "AddCost", "PlanWork", ...) — role defaults merged with the owner's
/// stored choice, and empty for a seat that is not Active. <c>null</c> only from an older server.
/// </param>
/// <param name="StatusReason">
/// spec: plr-d7-m1-multiuser-2026-10-26 (step 2) — ADDITIVE: the owner's written reason for the
/// last decision (a pause, a removal, a decline), or <c>null</c>.
/// </param>
/// <param name="IsRegistrant">
/// spec: plr-d7-m1-multiuser-2026-10-26 (step 2) — ADDITIVE: this member registered the farm
/// (<c>farms.owner_user_id</c>). Nobody may pause, remove or change him (plan §4), so the phone
/// shows no such control on his card.
/// </param>
/// <param name="JoinedVia">
/// spec: plr-d7-m1-multiuser-2026-10-26 (step 2) — ADDITIVE: how the seat came to be
/// ("SelfJoin" = typed the farm code, "QrScan", ...). Audit wording only, never authority.
/// </param>
/// <param name="RequestedAtUtc">
/// spec: plr-d7-m1-multiuser-2026-10-26 (step 2) — ADDITIVE: when the seat was made (for a waiting
/// request: when the person asked).
/// </param>
/// <param name="PhoneLast4">
/// spec: plr-d7-m1-multiuser-2026-10-26 (step 2, M-7) — ADDITIVE: the last four digits of the
/// member's account phone, so the owner sees who is really asking (names are self-typed). Only on
/// the owner-tier roster and the owner's decision answer; <c>null</c> when unknown — the phone then
/// shows nothing.
/// </param>
/// <param name="ApprovedByOwner">
/// spec: plr-d7-m1-multiuser-2026-10-26 (step 2, M-8) — ADDITIVE: an owner approved this seat (it
/// came in by asking — the typed farm code, or a farm-QR scan after the owner had stopped the
/// person), as opposed to a direct farm-QR join. Wording only, never authority.
/// </param>
/// <param name="CanConfirmRecords">
/// spec: plr-d10 (I27; founder D-44 §2) — ADDITIVE: this member may give a record the owner's
/// confirmation ("मालकाकडून खात्री"): the primary owner, or anyone holding the owner's switch — a
/// co-owner included, but never a co-owner by role alone. <c>null</c> only from an older server.
/// </param>
/// <param name="IsConfirmGrantEditable">
/// spec: plr-d10 (I27) — ADDITIVE: the caller (the primary owner) may give or take back THIS
/// co-owner's responsibility to confirm records. <c>true</c> only on a co-owner's row, only for the
/// primary owner. Worker and मुकादम rows keep their one switch (<c>IsGrantEditable</c>), which
/// covers labour and confirming together, as before. Older phones ignore it.
/// lane 2b: always <c>false</c> — the co-owner-only confirming switch is replaced by one switch
/// per authority (<paramref name="Authorities"/>, <paramref name="CanEditAuthorities"/>).
/// </param>
/// <param name="Authorities">
/// lane 2b (MU design §2, §11.1) — ADDITIVE: every authority this member holds on this farm — the
/// label grants none — each with its end (<c>null</c> = कायम). Stored and not yet ended, whatever
/// the seat's status (a paused person's card still shows what comes back on restore). The primary
/// account holder lists every authority, with no end. <c>null</c> only from an older server.
/// </param>
/// <param name="CanEditAuthorities">
/// lane 2b — ADDITIVE: the caller (the primary account holder) may set THIS member's authorities
/// (<c>PUT farms/{farmId}/memberships/{userId}/authorities</c>). Never on the primary account
/// holder's own row, never for anyone but the primary account holder (D-26). Older phones ignore it.
/// </param>
public sealed record LabourPermissionDto(
    Guid UserId,
    string Role,
    string Status,
    bool CanManageLabourRecords,
    bool HasExplicitGrant,
    string Source,
    bool IsGrantEditable,
    DateTime? LabourGrantExpiresAtUtc,
    string? DisplayName = null,
    IReadOnlyList<string>? Permissions = null,
    string? StatusReason = null,
    bool IsRegistrant = false,
    string? JoinedVia = null,
    DateTime? RequestedAtUtc = null,
    string? PhoneLast4 = null,
    bool ApprovedByOwner = false,
    bool? CanConfirmRecords = null,
    bool? IsConfirmGrantEditable = null,
    IReadOnlyList<AuthorityGrantDto>? Authorities = null,
    bool CanEditAuthorities = false,
    // spec: plr-d10 lane MU-4 — which plots this person covers ("AllPlots" / "ChosenPlots" / "OwnWork"; the primary owner
    // always "AllPlots") and, for chosen plots, the plots. The owner's team card shows "प्लॉट: …" from these. Additive (P11).
    string PlotScope = "AllPlots",
    IReadOnlyList<Guid>? PlotIds = null,
    // spec: plr-d10 lane MU-4 fix pass 1 (M7, P5) — additive. What this person EFFECTIVELY reads ("OwnWork" for a कामगार
    // whose seat covers every plot: the label narrows to his own records); the plot choices that change what he gets
    // (a कामगार: "OwnWork" / "ChosenPlots" — "AllPlots" would read exactly as "OwnWork"); and the responsibilities that
    // do nothing on this seat (edit farm setup without every plot; see money / see wages on an own-records seat). An
    // older phone ignores all three.
    string? EffectivePlotScope = null,
    IReadOnlyList<string>? PlotScopeChoices = null,
    IReadOnlyList<string>? AuthoritiesNotInForce = null,
    // spec: plr-d10 lane MU-2 — additive. The label the owner chose on a personal invitation ("CoOwner" / "Family" /
    // "Mukadam" / "Worker"; null for every older seat, which keeps reading its role — no guessing, D-8), and, on a waiting
    // request, the personal invitation it was claimed from: the owner's one tap applies exactly that grant.
    string? Label = null,
    Guid? PersonalInvitationId = null,
    // spec: plr-d10 pilot lane PERM — the kinds of work this person may RECORD on this farm, in the contract's order; left out when he may record
    // every kind (every seat until the registrant limits it, and the primary owner). The team card's "काय नोंदवू शकतात" row reads it. Additive (P11).
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    IReadOnlyList<string>? WorkKinds = null,
    // spec: farmer-experiments-fis-2026-11-30 (D-208) — may this seat start an experiment? null on the primary owner's row, who may always start.
    // r18-build-plan-2026-12-31 (F1): the start gate's answer, not the old प्रयोग switch - true on an active co-owner / family seat, false on
    // every other seat. What a seat sees and records is SeatRights. Additive (P11).
    bool? MayStartExperiments = null,
    // spec: r18-build-plan-2026-12-31 (F1, F6 option B) — the three seat rights (शेड्यूल बघणे, प्रयोग बघणे, निरीक्षण नोंदवणे) in their OWN key, never
    // in Authorities: the 13-name list an installed phone reads is unchanged, and its whole-set PUT of authorities cannot take them away. null on the
    // primary owner's row (he holds all three). Additive (P11).
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    SeatRightsDto? SeatRights = null);

/// <summary>
/// spec: r18-build-plan-2026-12-31 (F1, F6) — what this seat holds NOW of the three seat rights (the stored choice, else its role's default), the
/// rights it can never hold (<c>"SeeSchedule"</c> on a कामगार label or a स्वतःचं काम scope), and whether it is the owner tier (a co-owner / family
/// seat holds all three and they are not chosen).
/// </summary>
public sealed record SeatRightsDto(
    bool SeeSchedule,
    bool SeeExperiments,
    bool RecordObservations,
    IReadOnlyList<string> NotHoldable,
    bool OwnerTier);

/// <summary>
/// lane 2b (MU design §2, §11.1) — one authority a member holds on one farm, as the wire carries it:
/// the <c>FarmAuthority</c> NAME ("TakeAttendance", "ConfirmRecords", "SeeMoney", "SeeWages",
/// "ReviewMoney", "PlanWork", "AssignWork", "EditFarmSetup", "LabRecords", "ScheduleTemplates") and
/// the UTC instant it ends (<c>null</c> = कायम). Also the request item of the owner's authorities route.
/// </summary>
public sealed record AuthorityGrantDto(string Name, DateTime? ExpiresAtUtc);
